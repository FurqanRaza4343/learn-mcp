import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data: for every request it calls
// createServer() to make a fresh McpServer. Pass the factory itself, never a ready-made server.
// The MCP endpoint is /mcp (the handler's default route).
const handler = createMcpHandler(createServer);

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
