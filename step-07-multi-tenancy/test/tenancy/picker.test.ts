import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { MCP_PATH } from "../../src/auth-core.ts";
import { ALICE, ORIGIN, callTool, seedDatabase } from "../helpers.ts";

// An invited person, who then belongs to two companies, picks one while connecting.

beforeEach(seedDatabase);

const CLIENT_ID = "https://client.example/metadata.json";
const REDIRECT_URI = "https://client.example/callback";
// Cloudflare adds cf-connecting-ip to every real request; the test adds it so the rate limiter can tell callers apart.
const HEADERS = { Host: "localhost", Origin: ORIGIN, "cf-connecting-ip": "203.0.113.50" };

function call(path: string, init: RequestInit = {}) {
	return exports.default.fetch(`http://localhost${path}`, {
		redirect: "manual",
		...init,
		headers: { ...HEADERS, ...init.headers },
	});
}

async function registerClient() {
	const now = Date.now();
	// A client the server registers from its metadata document is linked to this server's /mcp
	// address at the same time (the mcp() plugin does that). The test does the same by hand.
	// Asking for the discovery document first makes the server create its resource row.
	await call("/.well-known/oauth-protected-resource");
	await env.DB.prepare('INSERT OR IGNORE INTO "oauthResource" ("id","identifier","name","createdAt","updatedAt") VALUES (\'r1\', ?1, \'mcp\', ?2, ?2)')
		.bind(`${ORIGIN}${MCP_PATH}`, now)
		.run();
	await env.DB.prepare(
		`INSERT INTO "oauthClient" ("id","clientId","name","redirectUris","tokenEndpointAuthMethod","grantTypes","responseTypes","requirePKCE","scopes","createdAt","updatedAt")
		 VALUES ('c1', ?1, 'Test Client', ?2, 'none', '["authorization_code","refresh_token"]', '["code"]', 1, '["openid","profile","email","offline_access"]', ?3, ?3)`,
	)
		.bind(CLIENT_ID, JSON.stringify([REDIRECT_URI]), now)
		.run();
	await env.DB.prepare('INSERT INTO "oauthClientResource" ("id","clientId","resourceId","createdAt") VALUES (\'l1\', ?1, ?2, ?3)')
		.bind(CLIENT_ID, `${ORIGIN}${MCP_PATH}`, now)
		.run();
}

// PKCE: the client invents a secret, sends only its hash first, and shows the secret at the end.
async function pkce() {
	const verifier = "v".repeat(64);
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
	return { verifier, challenge };
}

// What the login page's script does: keep only the signed part of its own address.
function signedPart(location: string): string {
	const params = new URL(location, ORIGIN).searchParams;
	const names = new Set(params.getAll("ba_param"));
	const signed = new URLSearchParams();
	for (const [key, value] of params) {
		if (key === "sig" || key === "ba_param" || names.has(key)) signed.append(key, value);
	}
	return signed.toString();
}

function cookiesFrom(response: Response): string {
	return response.headers
		.getSetCookie()
		.map((cookie) => cookie.split(";")[0])
		.join("; ");
}

const post = (path: string, cookie: string, body: object) =>
	call(path, {
		method: "POST",
		headers: { "Content-Type": "application/json", Cookie: cookie, "cf-connecting-ip": "203.0.113.60" },
		body: JSON.stringify(body),
	});

describe("invitation and company picker", () => {
	it("needs a verified address to accept, then lets the person choose the company", async () => {
		await registerClient();
		const signUp = await post("/api/auth/sign-up/email", "", {
			name: "Iqra Invitee",
			email: "iqra@example.com",
			password: "a-long-enough-password",
		});
		expect(signUp.status).toBe(200);
		const cookie = cookiesFrom(signUp);

		await callTool(1, "invite_member", { email: "Iqra@example.com" }, ALICE);
		const invitation = await env.DB.prepare('SELECT "id" FROM "invitation" WHERE "email" = \'iqra@example.com\'').first<{ id: string }>();
		const accept = () => post("/api/auth/organization/accept-invitation", cookie, { invitationId: invitation?.id });

		// Unverified: neither shown nor accepted.
		expect(await (await call("/invitations", { headers: { Cookie: cookie } })).text()).not.toContain("Karachi Foods");
		expect((await accept()).status).toBe(403);
		await env.DB.prepare('UPDATE "user" SET "emailVerified" = 1 WHERE "email" = \'iqra@example.com\'').run();
		expect(await (await call("/invitations", { headers: { Cookie: cookie } })).text()).toContain("Karachi Foods");
		expect((await accept()).status).toBe(200);

		const { challenge } = await pkce();
		const authorize = await call(
			`/api/auth/oauth2/authorize?${new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", scope: "openid", resource: `${ORIGIN}${MCP_PATH}` })}`,
			{ headers: { Cookie: cookie } },
		);
		const picker = authorize.headers.get("location") ?? "";
		expect(picker).toContain("/select-company");
		const page = await (await call(picker, { headers: { Cookie: cookie } })).text();
		expect(page).toContain("Karachi Foods");
		expect(page).toContain("Iqra Invitee company");
		expect(page).not.toContain("Lahore Mart");

		// A company the person does not belong to cannot be chosen.
		const wrong = await post("/api/auth/organization/set-active", cookie, { organizationId: "org_b" });
		expect(wrong.status).toBe(403);

		expect((await post("/api/auth/organization/set-active", cookie, { organizationId: "org_a" })).status).toBe(200);
		const continued = await post("/api/auth/oauth2/continue", cookie, { postLogin: true, oauth_query: signedPart(picker) });
		const { url } = (await continued.json()) as { url: string };
		// On to consent, not back to the picker.
		expect(url).toContain("/consent");
		expect(await (await call(url, { headers: { Cookie: cookie } })).text()).toContain("Karachi Foods");
	});
});
