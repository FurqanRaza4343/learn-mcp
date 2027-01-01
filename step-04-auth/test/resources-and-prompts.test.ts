import { beforeEach, describe, expect, it } from "vite-plus/test";
import { callTool, clearNotes, getPrompt, mcpRequest, readResource, seedDatabase } from "./helpers.ts";

beforeEach(async () => {
	await seedDatabase();
	await clearNotes();
});

// Each request needs its own id. A counter keeps the tests short.
let counter = 0;
const next = () => ++counter;

type Saved = { id: string; customer: string; text: string; tag?: string };

async function create(customer: string, text: string, tag?: string): Promise<Saved> {
	const { body } = await callTool(next(), "create_note", { customer, text, ...(tag ? { tag } : {}) });
	expect(body.result?.isError).toBeUndefined();
	return body.result?.structuredContent as Saved;
}

describe("the tag on a note", () => {
	it("is saved, returned and shown by list_notes when it is given", async () => {
		const saved = await create("Ali, Karachi Foods", "Wants a price list.", "follow-up");
		expect(saved.tag).toBe("follow-up");

		const { body } = await callTool(next(), "list_notes", {});
		const notes = (body.result?.structuredContent as { notes: Array<{ tag?: string }> }).notes;
		expect(notes[0]?.tag).toBe("follow-up");
		expect(body.result?.content?.[0]?.text).toContain("#follow-up");
	});

	it("is simply absent when it is not given", async () => {
		const saved = await create("Sara, Lahore Mart", "Asked about delivery.");
		expect("tag" in saved).toBe(false);
	});

	it("is refused when it is not a short lowercase label", async () => {
		for (const tag of ["Follow-Up", "follow up", "-x", "a".repeat(31)]) {
			const { body } = await callTool(next(), "create_note", { customer: "Ali", text: "x", tag });
			expect(body.result?.isError, tag).toBe(true);
		}
	});
});

describe("resources", () => {
	it("lists one template, note://{id}", async () => {
		const { body } = await mcpRequest(next(), "resources/templates/list");
		const templates = body.result?.resourceTemplates ?? [];
		expect(templates.map((t) => t.uriTemplate)).toEqual(["note://{id}"]);
		expect(templates[0]?.mimeType).toBe("text/plain");
	});

	it("lists no resources when there are no notes", async () => {
		const { body } = await mcpRequest(next(), "resources/list");
		expect(body.error).toBeUndefined();
		expect(body.result?.resources).toEqual([]);
	});

	it("lists every note by its address, newest first", async () => {
		const older = await create("Ali, Karachi Foods", "Older note.");
		// Ids start with a reversed clock, so notes made in different milliseconds sort newest first.
		await new Promise((resolve) => setTimeout(resolve, 5));
		const newer = await create("Sara, Lahore Mart", "Newer note.", "urgent");

		const { body } = await mcpRequest(next(), "resources/list");
		const resources = body.result?.resources ?? [];
		expect(resources.map((r) => r.uri)).toEqual([`note://${newer.id}`, `note://${older.id}`]);
		expect(resources[0]?.name).toContain("Sara, Lahore Mart");
		expect(resources[0]?.description).toBe("Newer note.");
		expect(resources[0]?.mimeType).toBe("text/plain");
	});

	it("reads one note as plain text, with the same facts get_note gives", async () => {
		const saved = await create("Ali, Karachi Foods", "Wants a price list on Friday.", "follow-up");

		const { body } = await readResource(next(), `note://${saved.id}`);
		expect(body.error).toBeUndefined();
		const content = body.result?.contents?.[0];
		expect(content?.uri).toBe(`note://${saved.id}`);
		expect(content?.mimeType).toBe("text/plain");
		expect(content?.text).toContain("Customer: Ali, Karachi Foods");
		expect(content?.text).toContain("Tag: follow-up");
		expect(content?.text).toContain("Note: Wants a price list on Friday.");

		const viaTool = await callTool(next(), "get_note", { id: saved.id });
		expect(viaTool.body.result?.structuredContent).toEqual(saved);
	});

	it("tells the client it may reuse a read for a short time, for itself only", async () => {
		const saved = await create("Ali", "Cache me.");
		const { body } = await readResource(next(), `note://${saved.id}`);
		expect(body.result?.ttlMs).toBe(30_000);
		expect(body.result?.cacheScope).toBe("private");
	});

	it("answers a missing note with an error that points to list_notes", async () => {
		const saved = await create("Ali", "Delete me.");
		await callTool(next(), "delete_note", { id: saved.id });

		const { body } = await readResource(next(), `note://${saved.id}`);
		expect(body.result).toBeUndefined();
		expect(body.error?.message).toContain("list_notes");
	});

	it("refuses an address that is not shaped like a note id", async () => {
		const { body } = await readResource(next(), "note://abc");
		expect(body.result).toBeUndefined();
		expect(body.error?.message).toContain("not a note address");
	});

	it("does not serve an address outside the template", async () => {
		const { body } = await readResource(next(), "file:///etc/passwd");
		expect(body.result).toBeUndefined();
		expect(body.error).toBeDefined();
	});
});

describe("the summarize_notes prompt", () => {
	it("is listed with one optional argument, tag", async () => {
		const { body } = await mcpRequest(next(), "prompts/list");
		const prompt = body.result?.prompts?.find((p) => p.name === "summarize_notes");
		expect(prompt).toBeDefined();
		expect(prompt?.description).toContain("summary");
		expect(prompt?.arguments).toEqual([expect.objectContaining({ name: "tag", required: false })]);
	});

	it("without a tag asks for all notes and points the model at the tools", async () => {
		const { body } = await getPrompt(next(), "summarize_notes");
		expect(body.error).toBeUndefined();
		const message = body.result?.messages?.[0];
		expect(message?.role).toBe("user");
		expect(message?.content.type).toBe("text");
		expect(message?.content.text).toContain("Use all of the saved notes");
		expect(message?.content.text).toContain("list_notes");
		expect(message?.content.text).toContain("get_note");
		expect(message?.content.text).toContain("do not create, change or delete");
	});

	it("with a tag limits the request to that tag, whatever the capitals", async () => {
		const { body } = await getPrompt(next(), "summarize_notes", { tag: "Follow-Up" });
		const text = body.result?.messages?.[0]?.content.text ?? "";
		expect(text).toContain('Only use notes tagged "follow-up"');
		expect(text).not.toContain("Use all of the saved notes");
	});

	it("treats an empty tag as no tag", async () => {
		const { body } = await getPrompt(next(), "summarize_notes", { tag: "" });
		expect(body.result?.messages?.[0]?.content.text).toContain("Use all of the saved notes");
	});

	it("changes nothing: asking for it twice leaves the notes as they were", async () => {
		await create("Ali", "Only note.");
		await getPrompt(next(), "summarize_notes");
		await getPrompt(next(), "summarize_notes", { tag: "urgent" });
		const { body } = await callTool(next(), "list_notes", {});
		expect((body.result?.structuredContent as { notes: unknown[] }).notes).toHaveLength(1);
	});

	it("does not exist under a made-up name", async () => {
		const { body } = await getPrompt(next(), "delete_everything");
		expect(body.result).toBeUndefined();
		expect(body.error).toBeDefined();
	});
});
