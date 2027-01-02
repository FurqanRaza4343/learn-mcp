import { env, exports } from "cloudflare:workers";
import { auth } from "../src/auth.ts";
import { MCP_PATH, ORG_CLAIM } from "../src/auth-core.ts";
import firstMigration from "../migrations/0001_better_auth.sql?raw";
import secondMigration from "../migrations/0002_member_unique.sql?raw";

// ---- people the tests act as ---------------------------------------------------------------
// Two companies. Alice and Bob are in company A (Alice is its admin, Bob a plain member), Carol
// is the admin of company B, and Dave has an account but belongs to no company. Erin is the admin
// of company E, the enterprise retailer with its own database.
export type Person = { userId: string; name: string; email: string; orgId: string | null; role: "admin" | "member" };
export const ALICE: Person = { userId: "u_alice", name: "Alice Admin", email: "alice@a.example", orgId: "org_a", role: "admin" };
export const BOB: Person = { userId: "u_bob", name: "Bob Member", email: "bob@a.example", orgId: "org_a", role: "member" };
export const CAROL: Person = { userId: "u_carol", name: "Carol Admin", email: "carol@b.example", orgId: "org_b", role: "admin" };
export const ERIN: Person = { userId: "u_erin", name: "Erin Enterprise", email: "erin@e.example", orgId: "org_e", role: "admin" };
export const DAVE: Person = { userId: "u_dave", name: "Dave Nobody", email: "dave@c.example", orgId: null, role: "member" };

// ---- the database ----------------------------------------------------------------------------

function statements(sql: string): string[] {
	return sql
		.split("\n")
		.filter((line) => !line.trim().startsWith("--"))
		.join("\n")
		.split(";")
		.map((statement) => statement.trim())
		.filter((statement) => statement !== "");
}

// Builds the real tables from the real migration files (the same SQL that is applied to D1),
// once per test file, then puts the four people and two companies in.
export async function seedDatabase(): Promise<void> {
	const exists = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user'").first();
	if (!exists) {
		await env.DB.batch([...statements(firstMigration), ...statements(secondMigration)].map((sql) => env.DB.prepare(sql)));
	}

	// Start from the same state every time: no sessions, no tokens, only these people.
	await env.DB.batch(
		[
			"rateLimit",
			"invitation",
			"oauthAccessToken",
			"oauthRefreshToken",
			"oauthConsent",
			"oauthClientResource",
			"oauthClient",
			"session",
			"account",
			"member",
			"organization",
			"user",
		].map(
			(table) => env.DB.prepare(`DELETE FROM "${table}"`),
		),
	);
	const now = Date.now();
	const people = [ALICE, BOB, CAROL, DAVE, ERIN];
	await env.DB.batch([
		...people.map((person) =>
			env.DB
				.prepare('INSERT INTO "user" ("id","name","email","emailVerified","createdAt","updatedAt") VALUES (?1,?2,?3,1,?4,?4)')
				.bind(person.userId, person.name, person.email, now),
		),
		env.DB.prepare('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)').bind("org_a", "Karachi Foods", "karachi-foods", now),
		env.DB.prepare('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)').bind("org_b", "Lahore Mart", "lahore-mart", now),
		env.DB.prepare('INSERT INTO "organization" ("id","name","slug","createdAt") VALUES (?1,?2,?3,?4)').bind("org_e", "Enterprise Retail", "enterprise-retail", now),
		...[ALICE, BOB, CAROL, ERIN].map((person, index) =>
			env.DB
				.prepare('INSERT INTO "member" ("id","organizationId","userId","role","createdAt") VALUES (?1,?2,?3,?4,?5)')
				.bind(`m_${person.userId}`, person.orgId, person.userId, person.role, now + index),
		),
	]);

	// The first signed token creates the server's signing key. Doing it here, once, keeps tests that
	// send many requests at the same moment from each trying to create a key.
	await tokenFor(ALICE);
}

// ---- access tokens ---------------------------------------------------------------------------
// A real client gets its token by signing in with GitHub, which a test cannot do. So the test signs
// a token with the server's own key, exactly as the OAuth flow would, and sends it as the caller's.
// The server still checks it from scratch: signature, issuer, audience and expiry.

export const ORIGIN = env.BETTER_AUTH_URL;

export async function issuer(): Promise<string> {
	return (await auth.$context).baseURL;
}

export type TokenOptions = {
	orgId?: string | null; // null leaves the company claim out
	audience?: string;
	issuer?: string;
	expiresInSeconds?: number;
	clientId?: string | null; // null leaves azp out
};

export async function tokenFor(person: Person, options: TokenOptions = {}): Promise<string> {
	const now = Math.floor(Date.now() / 1000);
	const orgId = options.orgId === undefined ? person.orgId : options.orgId;
	const clientId = options.clientId === undefined ? "https://client.example/metadata.json" : options.clientId;
	const { token } = await auth.api.signJWT({
		body: {
			payload: {
				sub: person.userId,
				iss: options.issuer ?? (await issuer()),
				aud: options.audience ?? `${ORIGIN}${MCP_PATH}`,
				iat: now,
				exp: now + (options.expiresInSeconds ?? 600),
				...(clientId === null ? {} : { azp: clientId }),
				...(orgId === null ? {} : { [ORG_CLAIM]: orgId }),
				scope: "openid",
			},
		},
	});
	return token;
}

// The 2026-07-28 spec has no handshake: every request says which protocol
// version it speaks and what the client can do, in `_meta`. The same version
// must also be sent as the `MCP-Protocol-Version` header, or the server
// answers 400. This helper adds both so each test stays short.
const PROTOCOL_VERSION = "2026-07-28";

type JsonRpcResult = {
	jsonrpc: "2.0";
	id: number;
	result?: {
		content?: Array<{ type: string; text: string }>;
		structuredContent?: Record<string, unknown>;
		tools?: Array<{
			name: string;
			description?: string;
			annotations?: Record<string, unknown>;
			inputSchema?: { properties?: Record<string, { description?: string }> };
		}>;
		isError?: boolean;
		// resources/list, resources/templates/list and resources/read
		resources?: Array<{ uri: string; name: string; description?: string; mimeType?: string }>;
		resourceTemplates?: Array<{ uriTemplate: string; name: string; mimeType?: string }>;
		contents?: Array<{ uri: string; mimeType?: string; text?: string }>;
		// prompts/list and prompts/get
		prompts?: Array<{ name: string; description?: string; arguments?: Array<{ name: string; required?: boolean }> }>;
		messages?: Array<{ role: string; content: { type: string; text: string } }>;
		// How long a client may reuse a result (cache hints on resources/read)
		ttlMs?: number;
		cacheScope?: string;
	};
	error?: { code: number; message: string };
};

// `as` is the person making the call (Alice unless a test says otherwise), a ready-made token
// string, or null for a caller who is not signed in at all.
export type Caller = Person | string | null;

export async function rawMcpRequest(
	id: number,
	method: string,
	params: Record<string, unknown> = {},
	as: Caller = ALICE,
): Promise<Response> {
	const token = as === null ? null : typeof as === "string" ? as : await tokenFor(as);
	return exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: {
			...(token === null ? {} : { Authorization: `Bearer ${token}` }),
			// The handler checks the Host header (a defence against DNS rebinding)
			// and allows localhost. A fetch made inside the test runtime does not
			// add one by itself, so without this the server answers 403.
			Host: "localhost",
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			"MCP-Protocol-Version": PROTOCOL_VERSION,
			"Mcp-Method": method,
			// The name header carries the tool or prompt name, or the resource address.
			...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}),
			...(typeof params.uri === "string" ? { "Mcp-Name": params.uri } : {}),
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id,
			method,
			params: {
				...params,
				_meta: {
					"io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
					"io.modelcontextprotocol/clientCapabilities": {},
				},
			},
		}),
	});
}

export async function mcpRequest(
	id: number,
	method: string,
	params: Record<string, unknown> = {},
	as: Caller = ALICE,
): Promise<{ status: number; body: JsonRpcResult }> {
	const response = await rawMcpRequest(id, method, params, as);
	return { status: response.status, body: (await response.json()) as JsonRpcResult };
}

// resources/read and prompts/get put the name in different params (uri, name), so the
// Mcp-Name header is set here for `uri` too.
export function readResource(id: number, uri: string, as: Caller = ALICE) {
	return mcpRequest(id, "resources/read", { uri }, as);
}

export function getPrompt(id: number, name: string, args: Record<string, string> = {}, as: Caller = ALICE) {
	return mcpRequest(id, "prompts/get", { name, arguments: args }, as);
}

export function callTool(id: number, name: string, args: Record<string, unknown>, as: Caller = ALICE) {
	return mcpRequest(id, "tools/call", { name, arguments: args }, as);
}
