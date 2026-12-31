import { env, exports } from "cloudflare:workers";

// Every test starts with an empty notes namespace, so no test depends on another one's notes.
export async function clearNotes(): Promise<void> {
	const { keys } = await env.NOTES.list({ prefix: "note:" });
	await Promise.all(keys.map((key) => env.NOTES.delete(key.name)));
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

export async function mcpRequest(
	id: number,
	method: string,
	params: Record<string, unknown> = {},
): Promise<{ status: number; body: JsonRpcResult }> {
	const response = await exports.default.fetch("http://localhost/mcp", {
		method: "POST",
		headers: {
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
	return { status: response.status, body: (await response.json()) as JsonRpcResult };
}

// resources/read and prompts/get put the name in different params (uri, name), so the
// Mcp-Name header is set here for `uri` too.
export function readResource(id: number, uri: string) {
	return mcpRequest(id, "resources/read", { uri });
}

export function getPrompt(id: number, name: string, args: Record<string, string> = {}) {
	return mcpRequest(id, "prompts/get", { name, arguments: args });
}

export function callTool(id: number, name: string, args: Record<string, unknown>) {
	return mcpRequest(id, "tools/call", { name, arguments: args });
}
