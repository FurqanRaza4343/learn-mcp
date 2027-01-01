import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { listNotes, newNoteId, notePrefix } from "../src/notes.ts";
import { ALICE, callTool, clearNotes, mcpRequest, seedDatabase } from "./helpers.ts";

const ID_SHAPE = /^[0-9a-z]{11}-[0-9a-f]{4}$/;

let requestId = 0;
const next = () => ++requestId;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SavedNote = { id: string; customer: string; text: string; createdAt: string };
type ListedNotes = { notes: Array<{ id: string; customer: string; preview: string }>; nextCursor?: string };

beforeEach(async () => {
	await seedDatabase();
	await clearNotes();
});

// A small helper: save a note through the real tool and give back what it returned.
async function create(customer: string, text: string): Promise<SavedNote> {
	const { body } = await callTool(next(), "create_note", { customer, text });
	return body.result?.structuredContent as SavedNote;
}

describe("how the tools are defined", () => {
	it("lists exactly the five tools, with annotations that match what each one does", async () => {
		const { status, body } = await mcpRequest(next(), "tools/list");
		expect(status).toBe(200);
		const tools = body.result?.tools ?? [];
		expect(tools.map((tool) => tool.name).sort()).toEqual([
			"create_note",
			"delete_note",
			"get_note",
			"list_company_members",
			"list_notes",
		]);
		const annotations = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations]));
		expect(annotations.list_notes).toMatchObject({ readOnlyHint: true });
		expect(annotations.get_note).toMatchObject({ readOnlyHint: true });
		expect(annotations.create_note).toMatchObject({ readOnlyHint: false, destructiveHint: false });
		expect(annotations.delete_note).toMatchObject({ readOnlyHint: false, destructiveHint: true });
		expect(annotations.list_company_members).toMatchObject({ readOnlyHint: true });
	});

	it("describes every tool and every parameter, because the model reads nothing else", async () => {
		const { body } = await mcpRequest(next(), "tools/list");
		for (const tool of body.result?.tools ?? []) {
			expect(tool.description?.length ?? 0, `${tool.name}: description`).toBeGreaterThan(60);
			for (const [name, schema] of Object.entries(tool.inputSchema?.properties ?? {})) {
				expect(schema.description, `${tool.name}.${name}`).toBeTruthy();
			}
		}
	});
});

describe("create_note", () => {
	it("saves a note and returns it with an id, in structured content and in text", async () => {
		const { body } = await callTool(next(), "create_note", {
			customer: "Ali, Karachi Foods",
			text: "Wants a price list on Friday.",
		});
		expect(body.result?.isError).toBeUndefined();
		const note = body.result?.structuredContent as SavedNote;
		expect(note.id).toMatch(ID_SHAPE);
		expect(note.customer).toBe("Ali, Karachi Foods");
		expect(note.text).toBe("Wants a price list on Friday.");
		expect(note.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
		expect(body.result?.content?.[0]?.text).toContain(note.id);
	});

	// Local tests run in one copy of the Worker, so a note kept in a variable would still pass every
	// other test. This one looks inside KV itself: the note must be in the store all copies share,
	// under a key that names the company and the user.
	it("writes the note to KV, under the company and the user, not to the Worker's memory", async () => {
		const note = await create("Ali", "Kept in KV.");
		const key = `org:org_a:user:u_alice:note:${note.id}`;
		expect(key).toBe(`${notePrefix({ orgId: ALICE.orgId ?? "", userId: ALICE.userId })}${note.id}`);
		const stored = await env.NOTES.get(key, { type: "json" });
		expect(stored).toEqual(note);
		// And nothing was written under the old, unscoped key from step 3.
		expect(await env.NOTES.get(`note:${note.id}`)).toBeNull();
	});

	it("trims spaces around the values it saves", async () => {
		const note = await create("  Sara  ", "  Call back.  ");
		expect(note.customer).toBe("Sara");
		expect(note.text).toBe("Call back.");
	});

	it("refuses an empty customer, an empty text and a text that is too long", async () => {
		for (const args of [
			{ customer: "", text: "Hello" },
			{ customer: "Ali", text: "   " },
			{ customer: "Ali", text: "x".repeat(501) },
			{ text: "No customer at all" },
		]) {
			const { body } = await callTool(next(), "create_note", args);
			expect(body.result?.isError, JSON.stringify(args).slice(0, 60)).toBe(true);
		}
	});
});

describe("get_note", () => {
	it("returns the whole note that create_note saved", async () => {
		const saved = await create("Ali", "Wants a price list on Friday.");
		const { body } = await callTool(next(), "get_note", { id: saved.id });
		expect(body.result?.isError).toBeUndefined();
		expect(body.result?.structuredContent).toEqual(saved);
		expect(body.result?.content?.[0]?.text).toContain("Wants a price list on Friday.");
	});

	it("says what to do when no note has that id", async () => {
		const { body } = await callTool(next(), "get_note", { id: newNoteId() });
		expect(body.result?.isError).toBe(true);
		expect(body.result?.content?.[0]?.text).toContain("list_notes");
	});

	it("rejects an id that is not shaped like an id, and says where real ids come from", async () => {
		const { body } = await callTool(next(), "get_note", { id: "abc" });
		expect(body.result?.isError).toBe(true);
		expect(body.result?.content?.[0]?.text).toContain("list_notes");
	});
});

describe("list_notes", () => {
	it("says so when there are no notes yet", async () => {
		const { body } = await callTool(next(), "list_notes", {});
		expect(body.result?.isError).toBeUndefined();
		expect(body.result?.structuredContent).toEqual({ notes: [] });
		expect(body.result?.content?.[0]?.text).toContain("create_note");
	});

	it("lists the newest note first", async () => {
		await create("First", "one");
		await wait(15);
		await create("Second", "two");
		await wait(15);
		await create("Third", "three");
		const { body } = await callTool(next(), "list_notes", {});
		const listed = body.result?.structuredContent as ListedNotes;
		expect(listed.notes.map((note) => note.customer)).toEqual(["Third", "Second", "First"]);
		expect(listed.nextCursor).toBeUndefined();
	});

	it("shows only the start of a long note, and get_note still gives all of it", async () => {
		const saved = await create("Ali", "x".repeat(300));
		const { body } = await callTool(next(), "list_notes", {});
		const [entry] = (body.result?.structuredContent as ListedNotes).notes;
		expect(entry?.preview.length).toBe(80);
		expect(entry?.preview.endsWith("…")).toBe(true);
		const whole = await callTool(next(), "get_note", { id: saved.id });
		expect((whole.body.result?.structuredContent as SavedNote).text).toHaveLength(300);
	});

	it("pages through the notes with a cursor", async () => {
		await create("A", "a");
		await wait(15);
		await create("B", "b");
		await wait(15);
		await create("C", "c");

		const first = await callTool(next(), "list_notes", { limit: 2 });
		const firstPage = first.body.result?.structuredContent as ListedNotes;
		expect(firstPage.notes).toHaveLength(2);
		expect(firstPage.nextCursor).toBeTruthy();

		const second = await callTool(next(), "list_notes", { limit: 2, cursor: firstPage.nextCursor });
		const secondPage = second.body.result?.structuredContent as ListedNotes;
		expect(secondPage.notes).toHaveLength(1);
		expect(secondPage.nextCursor).toBeUndefined();

		const customers = [...firstPage.notes, ...secondPage.notes].map((note) => note.customer);
		expect(customers).toEqual(["C", "B", "A"]);
	});

	it("refuses a limit outside 1 to 50", async () => {
		for (const limit of [0, 51]) {
			const { body } = await callTool(next(), "list_notes", { limit });
			expect(body.result?.isError, `limit ${limit}`).toBe(true);
		}
	});
});

describe("delete_note", () => {
	it("deletes a note, and then it can no longer be found", async () => {
		const saved = await create("Ali", "Remove me.");
		const { body } = await callTool(next(), "delete_note", { id: saved.id });
		expect(body.result?.isError).toBeUndefined();
		expect(body.result?.structuredContent).toEqual({ id: saved.id, deleted: true });

		const after = await callTool(next(), "get_note", { id: saved.id });
		expect(after.body.result?.isError).toBe(true);
	});

	it("gives a recoverable error for a note that does not exist, and changes nothing", async () => {
		const keep = await create("Keep", "Do not touch.");
		const { body } = await callTool(next(), "delete_note", { id: newNoteId() });
		expect(body.result?.isError).toBe(true);
		expect(body.result?.content?.[0]?.text).toContain("list_notes");
		const still = await callTool(next(), "get_note", { id: keep.id });
		expect(still.body.result?.isError).toBeUndefined();
	});
});

describe("listNotes when KV rejects the cursor", () => {
	// The local KV simulator accepts any cursor, but the real KV can refuse a made-up one. This
	// stand-in KV always refuses, so we can check the answer is a recoverable message, not a crash.
	it("answers with a message that says how to start again", async () => {
		const refusing = {
			list: () => Promise.reject(new Error("invalid cursor")),
		} as unknown as KVNamespace; // only list() is used on this path
		const result = await listNotes(refusing, { orgId: "org_a", userId: "u_alice" }, { limit: 20, cursor: "made-up" });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain("cursor");
	});
});

describe("newNoteId", () => {
	it("has the shape the tools accept", () => {
		expect(newNoteId()).toMatch(ID_SHAPE);
	});

	it("sorts a later time before an earlier one, the way KV sorts keys", () => {
		const earlier = newNoteId(1_800_000_000_000);
		const later = newNoteId(1_800_000_000_001);
		expect(later < earlier).toBe(true);
	});

	it("gives two notes from the same millisecond different ids", () => {
		const ids = new Set(Array.from({ length: 50 }, () => newNoteId(1_800_000_000_000)));
		expect(ids.size).toBeGreaterThan(40);
	});
});
