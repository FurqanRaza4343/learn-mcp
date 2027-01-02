import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "agents/mcp/server";
import { env } from "cloudflare:workers";
import { auth } from "./auth.ts";
import { MCP_PATH } from "./auth-core.ts";
import { withClient } from "./db.ts";
import { resolveCaller } from "./identity.ts";
import { consentPage, loginPage } from "./pages.ts";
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
		const resolved = await resolveCaller(env.DB, claims);
		if (!resolved.ok) return jsonRpcError(403, -32000, resolved.message);
		return mcpHandler.fetch(request, {
			authInfo: {
				// The token itself is not passed on: the tools never need it.
				token: "",
				clientId: typeof claims["azp"] === "string" ? claims["azp"] : "unknown",
				scopes: typeof claims["scope"] === "string" ? claims["scope"].split(" ") : [],
				extra: { caller: resolved.caller },
			},
		});
	},
	{ resource: `${env.BETTER_AUTH_URL}${MCP_PATH}` },
);

export default {
	async fetch(request) {
		const { hostname, pathname } = new URL(request.url);

		// Proves the Worker can reach Neon. Local only, so the deployed server has no open database route.
		if (pathname === "/health/db" && (hostname === "localhost" || hostname === "127.0.0.1")) {
			const result = await withClient((client) => client.query("SELECT current_database() AS database, 1 AS ok"));
			return Response.json(result.rows[0]);
		}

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
