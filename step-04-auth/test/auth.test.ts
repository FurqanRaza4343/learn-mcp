import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
	ALICE,
	CAROL,
	DAVE,
	ORIGIN,
	callTool,
	clearNotes,
	issuer,
	mcpRequest,
	rawMcpRequest,
	seedDatabase,
	tokenFor,
} from "./helpers.ts";

beforeEach(async () => {
	await seedDatabase();
	await clearNotes();
});

let counter = 0;
const next = () => ++counter;

const get = (path: string, headers: Record<string, string> = {}) =>
	exports.default.fetch(`http://localhost${path}`, { headers: { Host: "localhost", ...headers } });

describe("a caller who is not signed in", () => {
	it("is turned away with 401 and told where to sign in", async () => {
		const response = await rawMcpRequest(next(), "tools/list", {}, null);
		expect(response.status).toBe(401);
		const challenge = response.headers.get("www-authenticate") ?? "";
		expect(challenge).toMatch(/^Bearer/i);
		// RFC 9728: the address of the document that says which server to sign in at.
		expect(challenge).toContain("resource_metadata=");
		expect(challenge).toContain("/.well-known/oauth-protected-resource");
	});

	it("learns nothing: no tools, no notes, and nothing is written", async () => {
		const list = await rawMcpRequest(next(), "tools/list", {}, null);
		expect(JSON.stringify(await list.json())).not.toContain("create_note");

		const create = await rawMcpRequest(next(), "tools/call", { name: "create_note", arguments: { customer: "X", text: "y" } }, null);
		expect(create.status).toBe(401);
		const afterwards = await callTool(next(), "list_notes", {});
		expect(afterwards.body.result?.structuredContent).toEqual({ notes: [] });
	});

	it("gets a 401 for every other MCP call too, not just tools", async () => {
		for (const [method, params] of [
			["resources/list", {}],
			["resources/read", { uri: "note://abc" }],
			["prompts/list", {}],
			["prompts/get", { name: "summarize_notes" }],
		] as const) {
			const response = await rawMcpRequest(next(), method, params, null);
			expect(response.status, method).toBe(401);
		}
	});
});

describe("a caller with a bad token", () => {
	it("is refused when the token is made up", async () => {
		for (const fake of ["not-a-token", "aaa.bbb.ccc", "Bearer", "null"]) {
			const response = await rawMcpRequest(next(), "tools/list", {}, fake);
			expect(response.status, fake).toBe(401);
		}
	});

	it("is refused when the token was changed after it was signed", async () => {
		const token = await tokenFor(ALICE);
		const [header, payload, signature] = token.split(".");
		// Turn Alice's token into one for another user without the key: the signature no longer fits.
		const forgedPayload = btoa(JSON.stringify({ ...JSON.parse(atob(payload!.replaceAll("-", "+").replaceAll("_", "/"))), sub: CAROL.userId }))
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replaceAll("=", "");
		const response = await rawMcpRequest(next(), "tools/list", {}, `${header}.${forgedPayload}.${signature}`);
		expect(response.status).toBe(401);
	});

	it("is refused when the token was meant for another server", async () => {
		const token = await tokenFor(ALICE, { audience: "https://some-other-server.example/mcp" });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(401);
	});

	it("is refused when the token came from another issuer", async () => {
		const token = await tokenFor(ALICE, { issuer: "https://evil.example/api/auth" });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(401);
	});

	it("is refused when the token has expired", async () => {
		const token = await tokenFor(ALICE, { expiresInSeconds: -60 });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(401);
	});

	it("is refused when the token does not say which client it was issued to", async () => {
		const token = await tokenFor(ALICE, { clientId: null });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(401);
	});
});

describe("a caller with a good token but no right to a company", () => {
	it("is refused with 403 when the token names no company", async () => {
		const token = await tokenFor(ALICE, { orgId: null });
		const response = await rawMcpRequest(next(), "tools/list", {}, token);
		expect(response.status).toBe(403);
		expect(JSON.stringify(await response.json())).toContain("no company");
	});

	it("is refused with 403 when the token names a company the person is not in", async () => {
		// A real, signed token, but Alice does not belong to company B.
		const token = await tokenFor(ALICE, { orgId: "org_b" });
		const response = await rawMcpRequest(next(), "tools/call", { name: "list_notes", arguments: {} }, token);
		expect(response.status).toBe(403);
	});

	it("is refused with 403 when the person has an account but no company at all", async () => {
		const token = await tokenFor(DAVE, { orgId: "org_a" });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(403);
	});

	it("is refused with 403 when the company in the token does not exist", async () => {
		const token = await tokenFor(ALICE, { orgId: "org_does_not_exist" });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(403);
	});
});

describe("the endpoint itself", () => {
	it("answers a GET with 405 and says POST is the way in", async () => {
		const response = await get("/mcp");
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toContain("POST");
	});

	it("still answers with a signed-in caller as before", async () => {
		const { status, body } = await mcpRequest(next(), "tools/list");
		expect(status).toBe(200);
		expect(body.result?.tools?.length).toBeGreaterThan(0);
	});
});

describe("how a client finds out where to sign in", () => {
	it("publishes the protected resource document at the root and at the /mcp path", async () => {
		for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
			const response = await get(path);
			expect(response.status, path).toBe(200);
			const metadata = (await response.json()) as { resource: string; authorization_servers: string[] };
			expect(metadata.resource).toBe(`${ORIGIN}/mcp`);
			expect(metadata.authorization_servers).toEqual([await issuer()]);
		}
	});

	it("publishes the sign-in server's own document, with the endpoints a client needs", async () => {
		const path = `/.well-known/oauth-authorization-server${new URL(await issuer()).pathname}`;
		const response = await get(path);
		expect(response.status).toBe(200);
		const metadata = (await response.json()) as Record<string, unknown>;
		expect(metadata.issuer).toBe(await issuer());
		expect(String(metadata.authorization_endpoint)).toContain("/oauth2/authorize");
		expect(String(metadata.token_endpoint)).toContain("/oauth2/token");
		expect(String(metadata.jwks_uri)).toContain("/jwks");
		expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
		// Only a person can get a token: no app-only (client_credentials) tokens.
		expect(metadata.grant_types_supported).toEqual(["authorization_code", "refresh_token"]);
		// Nobody can register a client by hand: clients identify themselves with a metadata address.
		expect(metadata.registration_endpoint).toBeUndefined();
		expect(metadata.client_id_metadata_document_supported).toBe(true);
	});

	it("publishes the public signing keys and never a private part", async () => {
		await tokenFor(ALICE); // makes sure a key exists
		const response = await get("/api/auth/jwks");
		expect(response.status).toBe(200);
		const { keys } = (await response.json()) as { keys: Array<Record<string, unknown>> };
		expect(keys.length).toBeGreaterThan(0);
		for (const key of keys) {
			expect(key.kid).toBeTruthy();
			// "d" is the private part of an Ed25519 or RSA key.
			expect(key.d).toBeUndefined();
		}
	});
});

const OWN_ORIGIN = { Host: "localhost", "Content-Type": "application/json", Origin: ORIGIN };
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
	exports.default.fetch(`http://localhost${path}`, {
		method: "POST",
		headers: { ...OWN_ORIGIN, ...headers },
		body: JSON.stringify(body),
	});

describe("signing in with an e-mail address and a password", () => {
	const person = { name: "Zainab Khan", email: "zainab@example.com", password: "a-long-enough-password" };

	it("creates an account, a company of its own for it, and a session", async () => {
		const response = await post("/api/auth/sign-up/email", person, { "cf-connecting-ip": "203.0.113.10" });
		expect(response.status).toBe(200);
		const { user } = (await response.json()) as { user: { id: string; email: string } };
		expect(user.email).toBe(person.email);

		const member = await env.DB.prepare('SELECT "role" FROM "member" WHERE "userId" = ?1').bind(user.id).first<{ role: string }>();
		expect(member?.role).toBe("admin");
	});

	it("never stores the password itself, only a hash", async () => {
		await post("/api/auth/sign-up/email", person, { "cf-connecting-ip": "203.0.113.11" });
		const account = await env.DB.prepare('SELECT "password" FROM "account" WHERE "providerId" = \'credential\'').first<{ password: string }>();
		expect(account?.password).toBeTruthy();
		expect(account?.password).not.toContain(person.password);
		expect(account?.password.length).toBeGreaterThan(40);
	});

	it("signs the person in again with the right password and refuses a wrong one", async () => {
		await post("/api/auth/sign-up/email", person, { "cf-connecting-ip": "203.0.113.12" });
		const ok = await post("/api/auth/sign-in/email", { email: person.email, password: person.password }, { "cf-connecting-ip": "203.0.113.12" });
		expect(ok.status).toBe(200);
		const wrong = await post("/api/auth/sign-in/email", { email: person.email, password: "not-the-password-0" }, { "cf-connecting-ip": "203.0.113.12" });
		expect(wrong.status).toBe(401);
	});

	it("refuses a password that is too short", async () => {
		const response = await post("/api/auth/sign-up/email", { ...person, password: "short" }, { "cf-connecting-ip": "203.0.113.13" });
		expect(response.status).toBe(400);
	});

	it("slows down guessing: the sixth attempt in a minute from one address is refused", async () => {
		const headers = { "cf-connecting-ip": "203.0.113.14" };
		const statuses: number[] = [];
		for (let attempt = 0; attempt < 7; attempt++) {
			const response = await post("/api/auth/sign-in/email", { email: ALICE.email, password: `wrong-guess-${attempt}-xx` }, headers);
			statuses.push(response.status);
		}
		expect(statuses.slice(0, 5).every((status) => status === 401)).toBe(true);
		expect(statuses.slice(5)).toEqual([429, 429]);
		// A different address is not affected.
		const other = await post("/api/auth/sign-in/email", { email: ALICE.email, password: "wrong-guess-yy" }, { "cf-connecting-ip": "203.0.113.15" });
		expect(other.status).toBe(401);
	});

	it("refuses a request that carries a session cookie but comes from another website", async () => {
		// A cookie in the request means a browser is acting for a signed-in person. If the page that
		// triggered it belongs to another site, that is a cross-site request forgery attempt.
		const response = await post(
			"/api/auth/sign-in/email",
			{ email: person.email, password: person.password },
			{ Origin: "https://evil.example", Cookie: "better-auth.session_token=anything", "cf-connecting-ip": "203.0.113.16" },
		);
		expect(response.status).toBe(403);
	});

	it("has no other sign-in providers", async () => {
		const response = await post("/api/auth/sign-in/social", { provider: "github", callbackURL: "/" }, { "cf-connecting-ip": "203.0.113.17" });
		expect(response.status).toBeGreaterThanOrEqual(400);
	});

	it("does not hand out a plain session token at /api/auth/token", async () => {
		const response = await get("/api/auth/token");
		expect(response.status).toBeGreaterThanOrEqual(400);
	});
});
