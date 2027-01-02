import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { auth } from "./auth.ts";
import { MCP_PATH } from "./auth-core.ts";
import { consentPage, invitationsPage, loginPage, selectCompanyPage } from "./pages.ts";
import { resolveTenant } from "./router.ts";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data: for every request it calls
// createServer() to make a fresh McpServer. Pass the factory itself, never a ready-made server.
// legacy: "reject" turns away the old 2025 protocol, so every request is a modern one that
// carries its own details and is checked on its own.
const mcpHandler = createMcpHandler(createServer, { legacy: "reject" });

function jsonRpcError(status: number, code: number, message: string, headers: HeadersInit = {}): Response {
	return Response.json({ jsonrpc: "2.0", error: { code, message }, id: null }, { status, headers });
}

// Everything under /mcp passes through here. requireMcpAuth checks the access token (signature,
// issuer, audience = this server's /mcp address, expiry) and answers 401 with a WWW-Authenticate
// header, pointing at the discovery document, when it is missing or wrong. Only a request with a
// good token gets as far as the function below.
const protectedMcp = requireMcpAuth(
	auth,
	async (request, claims) => {
		// The user and the company come from the verified token. The role is looked up now, in
		// the database, so a removed or demoted person is stopped on this very request.
		const resolved = await resolveTenant(claims);
		if (!resolved.ok) return jsonRpcError(resolved.status, -32000, resolved.message);
		return mcpHandler.fetch(request, {
			authInfo: {
				// The token itself is not passed on: the tools never need it.
				token: "",
				clientId: typeof claims["azp"] === "string" ? claims["azp"] : "unknown",
				scopes: typeof claims["scope"] === "string" ? claims["scope"].split(" ") : [],
				extra: { tenant: resolved.tenant },
			},
		});
	},
	{ resource: `${env.BETTER_AUTH_URL}${MCP_PATH}` },
);

export default {
	async fetch(request) {
		const { pathname } = new URL(request.url);

		if (pathname === MCP_PATH) {
			// A browser asks first with OPTIONS (CORS). That answer holds no data, so it needs no token.
			if (request.method === "OPTIONS") return mcpHandler.fetch(request);
			// The 2026 protocol uses POST only. A GET (for example a browser visit) gets a plain 405.
			if (request.method !== "POST") {
				return jsonRpcError(405, -32000, "Use POST for MCP requests.", { Allow: "POST, OPTIONS" });
			}
			return protectedMcp(request);
		}

		// Sign-in, tokens, keys and the discovery documents. Better Auth answers these itself.
		if (pathname.startsWith("/api/auth/") || pathname.startsWith("/.well-known/")) {
			return auth.handler(request);
		}

		if (request.method === "GET" && pathname === "/login") return loginPage();
		if (request.method === "GET" && pathname === "/select-company") return describeCompanies(request);
		if (request.method === "GET" && pathname === "/invitations") return describeInvitations(request);
		if (request.method === "GET" && pathname === "/consent") return consentPage(await describeConsent(request));

		if (pathname === "/") {
			return new Response("Stockroom sales assistant: an MCP server. Connect to /mcp from Claude or ChatGPT.\n", {
				headers: { "Content-Type": "text/plain; charset=utf-8" },
			});
		}
		return new Response("Not found\n", { status: 404 });
	},
} satisfies ExportedHandler;

// What the consent page shows: the app's name and the company the user is connecting. If anything
// cannot be looked up, the page still works with plain wording, because the real permission check
// happens when the answer is posted (Better Auth verifies the signed query), not on this page.
async function describeConsent(request: Request) {
	const url = new URL(request.url);
	const clientId = url.searchParams.get("client_id") ?? "";
	let clientName = "An app";
	let company: string | null = null;
	try {
		const client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: request.headers });
		if (client && typeof client.client_name === "string" && client.client_name !== "") clientName = client.client_name;
	} catch {
		// Keep the plain wording.
	}
	try {
		const session = await auth.api.getSession({ headers: request.headers });
		const organizationId = session?.session["activeOrganizationId"];
		if (typeof organizationId === "string") {
			const row = await env.DB.prepare('SELECT "name" FROM "organization" WHERE "id" = ?1')
				.bind(organizationId)
				.first<{ name: string }>();
			company = row?.name ?? null;
		}
	} catch {
		// Keep the plain wording.
	}
	return {
		clientName,
		company,
		scopes: (url.searchParams.get("scope") ?? "").split(" ").filter((scope) => scope !== ""),
	};
}

// The company picker lists only the signed-in person's own companies. Choosing one is checked by
// Better Auth (set-active refuses a company the person does not belong to).
async function describeCompanies(request: Request) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return selectCompanyPage([]);
	const { results } = await env.DB.prepare(
		`SELECT o."id" AS id, o."name" AS name FROM "member" m JOIN "organization" o ON o."id" = m."organizationId"
		 WHERE m."userId" = ?1 ORDER BY o."name" LIMIT 50`,
	)
		.bind(session.user.id)
		.all<{ id: string; name: string }>();
	return selectCompanyPage(results);
}

// Invitations are shown only for a verified address, and only for the signed-in person's own.
async function describeInvitations(request: Request) {
	const session = await auth.api.getSession({ headers: request.headers });
	if (!session) return invitationsPage({ state: "signed_out" });
	if (!session.user.emailVerified) return invitationsPage({ state: "unverified" });
	const { results } = await env.DB.prepare(
		`SELECT i."id" AS id, o."name" AS company, i."role" AS role
		 FROM "invitation" i JOIN "organization" o ON o."id" = i."organizationId"
		 WHERE lower(i."email") = ?1 AND i."status" = 'pending' AND i."expiresAt" > ?2 LIMIT 20`,
	)
		.bind(session.user.email.toLowerCase(), new Date().toISOString())
		.all<{ id: string; company: string; role: string }>();
	return invitationsPage({ state: "list", invitations: results });
}
