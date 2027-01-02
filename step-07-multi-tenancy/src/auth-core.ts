import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";
import { jwt, organization } from "better-auth/plugins";

// This file builds the Better Auth instance and imports nothing from Cloudflare. That matters:
// the same function builds the real auth (src/auth.ts, with the D1 database) and, in
// scripts/generate-auth-migration.ts, a throwaway auth on an in-memory database whose only job is
// to print the SQL for the tables. One configuration, so the tables can never drift from the code.

export type AuthConfig = {
	// D1 in the Worker, an in-memory SQLite database when the schema is generated.
	database: NonNullable<BetterAuthOptions["database"]>;
	// At least 32 random characters. It signs sessions and encrypts the token-signing keys.
	secret: string;
	// The public origin of this Worker, with no path and no trailing slash, e.g. https://x.workers.dev
	origin: string;
	// How a client's metadata document is downloaded: see src/cimd-fetch.ts.
	fetchClientMetadataResource: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};

// Names used by more than one file, kept in one place.
export const MCP_PATH = "/mcp";
export const LOGIN_PATH = "/login";
export const CONSENT_PATH = "/consent";
export const SELECT_COMPANY_PATH = "/select-company";
// The access token carries the company the user chose when they connected, as this claim.
export const ORG_CLAIM = "org_id";
// A company has exactly two roles in this step.
export const ROLES = ["admin", "member"] as const;
export type Role = (typeof ROLES)[number];

export function buildAuth(config: AuthConfig) {
	// Every user gets a personal company the first time they sign in, so every signed-in user
	// belongs to at least one company (a "tenant") and every sales row has an owner.
	// It returns the company the new session will act for.
	async function ensureCompany(userId: string): Promise<string> {
		const context = await auth.$context;
		const [first] = await context.adapter.findMany<{ organizationId: string }>({
			model: "member",
			where: [{ field: "userId", value: userId }],
			sortBy: { field: "createdAt", direction: "asc" },
			limit: 1,
		});
		if (first) return first.organizationId;

		const user = await context.internalAdapter.findUserById(userId);
		const created = await auth.api.createOrganization({
			body: {
				name: `${user?.name ?? "My"} company`,
				// One personal company per user, so the user's own id makes the slug unique.
				slug: `company-${userId.toLowerCase()}`,
				// Server-side only: a browser cannot send this, because the endpoint reads it only
				// when no session is attached to the call.
				userId,
			},
		});
		if (!created) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not create the user's company." });
		return created.id;
	}

	async function companyCount(userId: string): Promise<number> {
		const context = await auth.$context;
		return context.adapter.count({ model: "member", where: [{ field: "userId", value: userId }] });
	}

	const auth = betterAuth({
		appName: "Stockroom",
		baseURL: config.origin,
		secret: config.secret,
		database: config.database,

		// Sign-in with an e-mail address and a password. Better Auth stores only a salted scrypt hash of
		// the password, never the password itself. No e-mail is sent in this step, so an address is not
		// verified: that is a known limit (see NOTES.md), not an oversight.
		emailAndPassword: {
			enabled: true,
			minPasswordLength: 10,
			maxPasswordLength: 128,
			autoSignIn: true,
		},

		// Guessing passwords is the main attack on this kind of sign-in, so each address (a caller's IP)
		// gets only a few tries a minute. The counters live in the database, not in memory: a Worker runs
		// as many copies at once, and a counter in memory would give an attacker a fresh allowance on each.
		rateLimit: {
			enabled: true,
			storage: "database",
			window: 60,
			max: 100,
			customRules: {
				"/sign-in/email": { window: 60, max: 5 },
				"/sign-up/email": { window: 60, max: 5 },
			},
		},

		advanced: {
			// On Workers the caller's address is in this header, not in a socket.
			ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
			// Better Auth switches its origin and CSRF checks off when it thinks it runs in a test.
			// Saying "false" out loud keeps them on everywhere, so the tests see what production sees.
			disableOriginCheck: false,
			disableCSRFCheck: false,
		},

		// jwt() signs the access tokens that clients send to /mcp. Its /token route would hand
		// ordinary session tokens to anyone with a session, which nothing here needs, so it is off.
		disabledPaths: ["/token"],

		databaseHooks: {
			session: {
				create: {
					// Runs every time a session is created (that is, at every sign-in). It records
					// which company the session acts for. A person with several companies picks
					// one on the company page while connecting.
					before: async (session): Promise<{ data: Record<string, unknown> }> => ({
						data: { ...session, activeOrganizationId: await ensureCompany(session.userId) },
					}),
				},
			},
		},

		plugins: [
			// Companies, members and roles. The person who creates a company is its admin.
			// An invitation can be accepted only by a signed-in user whose e-mail address is verified.
			organization({ creatorRole: "admin", requireEmailVerificationOnInvitation: true }),

			// Signing keys for the access tokens (stored in the database, private part encrypted).
			jwt({ disableSettingJwtHeader: true }),

			// This makes the app an OAuth server for MCP clients, and publishes the discovery
			// documents that tell Claude and ChatGPT where to sign in.
			mcp({
				loginPage: LOGIN_PATH,
				consentPage: CONSENT_PATH,
				// The tokens are made for this address only. A token for another server is refused.
				resource: `${config.origin}${MCP_PATH}`,
				// Only a person who signs in and allows the app may get a token (plus a refresh token to stay
				// signed in). The "client_credentials" grant, which lets an app get a token with no person at
				// all, is switched off: nothing in this server has a use for it.
				grantTypes: ["authorization_code", "refresh_token"],
				postLogin: {
					// A person in more than one company picks which one this connection speaks for.
					page: SELECT_COMPANY_PATH,
					// isContinuation is true on the way back from that page. Redirecting again would loop.
					shouldRedirect: async ({ user, isContinuation }) => !isContinuation && (await companyCount(user.id)) > 1,
					// The consent is stored per company, and that company id travels into the token.
					consentReferenceId: ({ session }) => {
						const activeOrganizationId = session["activeOrganizationId"];
						if (typeof activeOrganizationId !== "string" || activeOrganizationId === "") {
							throw new APIError("FORBIDDEN", { message: "This account does not belong to a company." });
						}
						return activeOrganizationId;
					},
				},
				// The company goes into the signed token. The server later reads it from there and
				// never from anything a client can type.
				customAccessTokenClaims: ({ referenceId }) => (referenceId ? { [ORG_CLAIM]: referenceId } : {}),
			}),

			// Lets a client use an https:// address as its client_id (Client ID Metadata Documents),
			// so nobody has to register by hand.
			cimd({
				fetchClientMetadataResource: config.fetchClientMetadataResource,
				metadataProfile: "mcp-2026-07-28",
			}),
		],
	});

	return auth;
}

export type Auth = ReturnType<typeof buildAuth>;
