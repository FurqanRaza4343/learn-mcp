import { ORG_CLAIM, type Role } from "./auth-core.ts";

// Who is calling, as the server will treat them for one request.
// It is built from two things only: the verified access token (user and company) and the
// database (the role). Nothing a client can type, such as a tool argument, ever feeds it.
export type Caller = {
	userId: string;
	orgId: string;
	role: Role;
};

// The claims of the access token, after Better Auth has verified the signature, the issuer,
// the audience (this server) and the expiry.
export type TokenClaims = { sub?: unknown; [claim: string]: unknown };

export type CallerResult =
	| { ok: true; caller: Caller }
	| { ok: false; message: string };

// The role is read from the member table on EVERY request, not copied into the token. A token
// lives for a while, and a person can be demoted or removed in that time. Because the database is
// asked each time, the change takes effect on the very next call.
export async function resolveCaller(db: D1Database, claims: TokenClaims): Promise<CallerResult> {
	const userId = claims.sub;
	const orgId = claims[ORG_CLAIM];
	if (typeof userId !== "string" || userId === "" || typeof orgId !== "string" || orgId === "") {
		return { ok: false, message: "This sign-in has no company. Disconnect and connect again to sign in." };
	}

	const row = await db
		.prepare('SELECT "role" FROM "member" WHERE "organizationId" = ?1 AND "userId" = ?2 LIMIT 1')
		.bind(orgId, userId)
		.first<{ role: string }>();
	if (!row) {
		return { ok: false, message: "You are not a member of this company (any more). Ask a company admin to add you." };
	}

	// "owner" is not used in this step, but if someone ever has it, it counts as admin.
	// Any other value gets the smaller set of rights.
	const role: Role = row.role === "admin" || row.role === "owner" ? "admin" : "member";
	return { ok: true, caller: { userId, orgId, role } };
}
