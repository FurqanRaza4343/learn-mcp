import { createMcpHandler } from "agents/mcp/server";
import { createServer } from "./server.ts";

// Built once, when the Worker starts. It holds no request data: for every request it calls
// createServer() to make a fresh McpServer. Pass the factory itself, never a ready-made server.
// The MCP endpoint is /mcp (the handler's default route).
//
// handler.notify is the one thing the tools need from the outside: it tells every client that
// has an open subscriptions/listen stream on THIS handler that the list of resources changed.
// It reaches only streams held by this same running copy of the Worker; a client connected to
// another copy hears nothing, and it still sees the change the next time it calls resources/list.
const handler = createMcpHandler(() =>
	createServer({ onNotesChanged: () => handler.notify.resourcesChanged() }),
);

export default {
	fetch(request, env, ctx) {
		return handler(request, env, ctx);
	},
} satisfies ExportedHandler;
