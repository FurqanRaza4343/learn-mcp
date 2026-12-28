import { McpServer } from "@modelcontextprotocol/server";
import {
	getTime,
	getTimeInput,
	getTimeOutput,
	greet,
	greetInput,
	greetOutput,
} from "./tools.ts";

// createMcpHandler calls this for EVERY request. A fresh McpServer each time means nothing one
// caller sends can be seen by another, and any copy of the Worker can answer any request.
// Never keep a server, a user or a request in a variable outside this function.
export function createServer(): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-01", version: "1.0.0" });

	// Both tools only read or compute: they change nothing anywhere, so they are safe to repeat.
	const safeToRepeat = {
		readOnlyHint: true,
		destructiveHint: false,
		idempotentHint: true,
		openWorldHint: false,
	};

	server.registerTool(
		"greet",
		{
			title: "Greet someone",
			description:
				"Say hello to one person by name. Use it when the user asks to greet, welcome or say hello to someone. It only builds the greeting text: it looks nothing up and changes nothing.",
			inputSchema: greetInput,
			outputSchema: greetOutput,
			annotations: safeToRepeat,
		},
		(args) => {
			const output = greet(args);
			return { content: [{ type: "text", text: output.greeting }], structuredContent: output };
		},
	);

	server.registerTool(
		"get_time",
		{
			title: "Get the current time",
			description:
				"Get the current date and time, in UTC or in a given IANA time zone such as Asia/Karachi. Use it when the user asks what time or date it is now. It cannot convert a time that is not now.",
			inputSchema: getTimeInput,
			outputSchema: getTimeOutput,
			annotations: safeToRepeat,
		},
		(args) => {
			const result = getTime(args.timezone);
			if (!result.ok) {
				return { content: [{ type: "text", text: result.message }], isError: true };
			}
			const output = result.value;
			return {
				content: [{ type: "text", text: `${output.local} (${output.timezone})` }],
				structuredContent: output,
			};
		},
	);

	return server;
}
