import { beforeEach, expect, it } from "vite-plus/test";
import { callTool, clearNotes, seedDatabase } from "./helpers.ts";

beforeEach(async () => {
	await seedDatabase();
	await clearNotes();
});

// One isolate serves many requests at once, so anything created at module level is shared
// between them. This test fires 20 create_note calls at the same moment, each about its own
// customer, and checks that every reply holds only its own customer and a different id. If the
// McpServer, or the note being built, were kept at module level, replies could be mixed up.
// It then checks that all 20 notes really reached KV, the store every copy of the Worker shares.
it("saves 20 concurrent notes without mixing them up", async () => {
	const customers = Array.from({ length: 20 }, (_, i) => `Customer${i + 1}`);

	const replies = await Promise.all(
		customers.map((customer, i) =>
			callTool(i + 1, "create_note", { customer, text: `Note for ${customer}` }),
		),
	);

	replies.forEach((reply, i) => {
		const customer = customers[i];
		expect(reply.status).toBe(200);
		expect(reply.body.id).toBe(i + 1);
		expect(reply.body.result?.isError).toBeUndefined();
		expect(reply.body.result?.structuredContent).toMatchObject({
			customer,
			text: `Note for ${customer}`,
		});
		// No other caller's customer may appear in this reply.
		const everything = JSON.stringify(reply.body.result);
		for (const other of customers.filter((name) => name !== customer)) {
			// "Customer1" is a prefix of "Customer10", so compare whole words.
			expect(everything).not.toMatch(new RegExp(`\\b${other}\\b`));
		}
	});

	const ids = replies.map((reply) => reply.body.result?.structuredContent?.id);
	expect(new Set(ids).size).toBe(20);

	const listed = await callTool(100, "list_notes", { limit: 50 });
	const notes = (listed.body.result?.structuredContent as { notes: Array<{ customer: string }> }).notes;
	expect(notes.map((note) => note.customer).sort()).toEqual([...customers].sort());
});
