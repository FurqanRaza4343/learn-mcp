import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { MCP_PATH } from "../src/auth-core.ts";
import { ORIGIN, issuer, seedDatabase } from "./helpers.ts";

// The whole journey a real client makes, played step by step against the real server:
// find the sign-in, sign up, allow the app, swap the code for a token, call /mcp with it.
// The only thing the test does for the client is register it (a real client is registered by the
// server itself, from its metadata document, which needs the internet).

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

describe("a client connecting for the first time", () => {
	it("goes from the first request to a working token for the right person and company", async () => {
		await registerClient();
		const { verifier, challenge } = await pkce();
		const authorize = `/api/auth/oauth2/authorize?${new URLSearchParams({
			client_id: CLIENT_ID,
			redirect_uri: REDIRECT_URI,
			response_type: "code",
			code_challenge: challenge,
			code_challenge_method: "S256",
			scope: "openid offline_access",
			resource: `${ORIGIN}${MCP_PATH}`,
			state: "abc123",
		})}`;

		// 1. Not signed in, so the server sends the person to the sign-in page, carrying a signed copy of the request.
		const first = await call(authorize);
		expect(first.status).toBe(302);
		const loginAddress = first.headers.get("location") ?? "";
		expect(loginAddress).toContain("/login");
		expect(loginAddress).toContain("sig=");
		expect((await call(loginAddress)).status).toBe(200);

		// 2. The person creates an account. The page sends back the signed part, and the server answers with where to go next.
		const signUp = await call("/api/auth/sign-up/email", {
			method: "POST",
			headers: { "Content-Type": "application/json", "cf-connecting-ip": "203.0.113.50" },
			body: JSON.stringify({
				name: "Flow Tester",
				email: "flow@example.com",
				password: "a-long-enough-password",
				callbackURL: "/",
				oauth_query: signedPart(loginAddress),
			}),
		});
		expect(signUp.status).toBe(200);
		const signUpBody = (await signUp.json()) as { url?: string; redirect?: boolean };
		const cookie = cookiesFrom(signUp);
		expect(cookie).toContain("session_token");

		// 3. The original request is picked up again, and the server asks for the person's consent.
		const consentAddress = signUpBody.url ?? "";
		expect(consentAddress, JSON.stringify(signUpBody)).toContain("/consent");
		const consentPage = await call(consentAddress, { headers: { Cookie: cookie } });
		expect(consentPage.status).toBe(200);
		expect(await consentPage.text()).toContain("Flow Tester company");

		// 4. The person allows it. The server answers with the client's own address plus a one-time code.
		const consent = await call("/api/auth/oauth2/consent", {
			method: "POST",
			headers: { "Content-Type": "application/json", Cookie: cookie, "cf-connecting-ip": "203.0.113.50" },
			body: JSON.stringify({ accept: true, oauth_query: signedPart(consentAddress) }),
		});
		expect(consent.status).toBe(200);
		const { url: callbackUrl } = (await consent.json()) as { url: string };
		const callback = new URL(callbackUrl);
		expect(callback.origin + callback.pathname).toBe(REDIRECT_URI);
		expect(callback.searchParams.get("state")).toBe("abc123");
		const code = callback.searchParams.get("code");
		expect(code).toBeTruthy();

		// 5. The client swaps the code (and its PKCE secret) for an access token meant for /mcp.
		const token = await call("/api/auth/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded", "cf-connecting-ip": "203.0.113.51" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: code ?? "",
				code_verifier: verifier,
				client_id: CLIENT_ID,
				redirect_uri: REDIRECT_URI,
				resource: `${ORIGIN}${MCP_PATH}`,
			}),
		});
		const tokenBody = (await token.json()) as { access_token?: string; refresh_token?: string; token_type?: string };
		expect(token.status, JSON.stringify(tokenBody)).toBe(200);
		expect(tokenBody.token_type?.toLowerCase()).toBe("bearer");
		const accessToken = tokenBody.access_token ?? "";

		// The token names this person and their company, and is made for this server only.
		const payload = JSON.parse(atob(accessToken.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))) as Record<string, unknown>;
		const member = await env.DB.prepare('SELECT "organizationId", "userId" FROM "member" WHERE "role" = \'admin\' AND "userId" = ?1')
			.bind(payload.sub)
			.first<{ organizationId: string; userId: string }>();
		expect(member).toBeTruthy();
		expect(payload.org_id).toBe(member?.organizationId);
		// openid adds the user-info address as a second audience; /mcp must be one of them.
		expect(payload.aud).toContain(`${ORIGIN}${MCP_PATH}`);
		expect(payload.iss).toBe(await issuer());
		expect(payload.azp).toBe(CLIENT_ID);

		// 6. The token works at /mcp, and the note lands under this person and company.
		const call6 = await exports.default.fetch("http://localhost/mcp", {
			method: "POST",
			headers: {
				Host: "localhost",
				Authorization: `Bearer ${accessToken}`,
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": "2026-07-28",
				"Mcp-Method": "tools/call",
				"Mcp-Name": "create_note",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method: "tools/call",
				params: {
					name: "create_note",
					arguments: { customer: "Flow customer", text: "Saved through the whole OAuth flow." },
					_meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
				},
			}),
		});
		expect(call6.status).toBe(200);
		const { keys } = await env.NOTES.list({ prefix: `org:${member?.organizationId}:user:${member?.userId}:note:` });
		expect(keys).toHaveLength(1);

		// And the same code cannot be used twice.
		const again = await call("/api/auth/oauth2/token", {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded", "cf-connecting-ip": "203.0.113.52" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				code: code ?? "",
				code_verifier: verifier,
				client_id: CLIENT_ID,
				redirect_uri: REDIRECT_URI,
				resource: `${ORIGIN}${MCP_PATH}`,
			}),
		});
		expect(again.status).toBeGreaterThanOrEqual(400);
	});

	it("refuses to start a sign-in without PKCE", async () => {
		await registerClient();
		const { challenge } = await pkce();
		const first = await call(
			`/api/auth/oauth2/authorize?${new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", scope: "openid", resource: `${ORIGIN}${MCP_PATH}` })}`,
		);
		expect(first.status).toBe(302);
		// Without PKCE a client cannot even start: the plain request is refused.
		const plain = await call(
			`/api/auth/oauth2/authorize?${new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: "code", scope: "openid", resource: `${ORIGIN}${MCP_PATH}` })}`,
		);
		expect(plain.status).toBe(302);
		expect(plain.headers.get("location") ?? "").not.toContain("/login");
	});

	it("refuses a redirect address that the client did not register", async () => {
		await registerClient();
		const { challenge } = await pkce();
		const response = await call(
			`/api/auth/oauth2/authorize?${new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: "https://evil.example/steal", response_type: "code", code_challenge: challenge, code_challenge_method: "S256", scope: "openid", resource: `${ORIGIN}${MCP_PATH}` })}`,
		);
		const location = response.headers.get("location") ?? "";
		expect(location).not.toContain("evil.example/steal?code=");
		expect(location).not.toContain("/login");
	});
});
