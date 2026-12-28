import { expect, it } from "vite-plus/test";
import { callTool } from "./helpers.ts";

// One isolate serves many requests at once, so anything created at module
// level is shared between them. This test fires 20 calls at the same moment,
// each with its own name, and checks every reply holds only its own name.
// If the McpServer were built once at module level, replies could be mixed up.
it("answers 20 concurrent greet calls, each with its own name", async () => {
	const names = Array.from({ length: 20 }, (_, i) => `Person${i + 1}`);

	const replies = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));

	replies.forEach((reply, i) => {
		const name = names[i];
		expect(reply.status).toBe(200);
		expect(reply.body.id).toBe(i + 1);
		expect(reply.body.result?.isError).toBeUndefined();
		expect(reply.body.result?.structuredContent).toEqual({
			greeting: `Hello, ${name}! Welcome to Stockroom.`,
		});
		expect(reply.body.result?.content?.[0]?.text).toBe(`Hello, ${name}! Welcome to Stockroom.`);
		// No other caller's name may appear in this reply.
		for (const other of names.filter((n) => n !== name)) {
			// "Person1" is a prefix of "Person10", so compare whole words.
			expect(reply.body.result?.content?.[0]?.text).not.toMatch(new RegExp(`\\b${other}\\b`));
		}
	});
});
