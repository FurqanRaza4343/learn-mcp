import { McpServer, ResourceNotFoundError, ResourceTemplate } from "@modelcontextprotocol/server";
import { env } from "cloudflare:workers";
import { z } from "zod";
import {
	NOTE_URI_TEMPLATE,
	createNote,
	createNoteInput,
	createNoteOutput,
	deleteNote,
	deleteNoteInput,
	deleteNoteOutput,
	getNote,
	getNoteInput,
	getNoteOutput,
	listNoteResources,
	listNotes,
	listNotesInput,
	listNotesOutput,
	noteToText,
} from "./notes.ts";

// What createServer needs from the outside. The handler in index.ts passes a function that
// tells every client with an open subscription that the list of resources changed.
export type ServerOptions = {
	onNotesChanged?: () => void;
};

// Annotations are hints that tell the host what a tool does, so it can decide when to ask the
// user first. They are not a lock: the server still has to behave.
const readsOnly = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};

// An error the model can read and act on, instead of an exception it cannot.
function failure(message: string) {
	return { content: [{ type: "text" as const, text: message }], isError: true };
}

function summarizeList(output: z.infer<typeof listNotesOutput>): string {
	if (output.notes.length === 0) return "There are no notes yet. Use create_note to save one.";
	const lines = output.notes.map(
		(note) => `- ${note.id} | ${note.customer}${note.tag ? ` | #${note.tag}` : ""} | ${note.preview}`,
	);
	const more = output.nextCursor
		? `\nMore notes exist. Call list_notes again with cursor "${output.nextCursor}".`
		: "";
	return `${output.notes.length} note(s), newest first:\n${lines.join("\n")}${more}`;
}

// createMcpHandler calls this for EVERY request. A fresh McpServer each time means nothing one
// caller sends can be seen by another, and any copy of the Worker can answer any request.
// Never keep a server, a user or a request in a variable outside this function.
export function createServer(options: ServerOptions = {}): McpServer {
	const server = new McpServer({ name: "learn-mcp-step-03", version: "1.0.0" });

	// The notes namespace, bound as NOTES in cloudflare.config.ts. It is the same store for every
	// copy of the Worker, which is why the notes survive between calls.
	const kv = env.NOTES;

	server.registerTool(
		"list_notes",
		{
			title: "List notes",
			description:
				"List the saved account notes, newest first, to see what exists or to find a note. Use it when the user wants to browse, review or look for notes, or when you do not have a note's id. Each entry has the id, the customer, the date and the start of the text; use get_note to read one in full. It changes nothing.",
			inputSchema: listNotesInput,
			outputSchema: listNotesOutput,
			annotations: readsOnly,
		},
		async (args) => {
			const result = await listNotes(kv, args);
			if (!result.ok) return failure(result.message);
			return {
				content: [{ type: "text", text: summarizeList(result.value) }],
				structuredContent: result.value,
			};
		},
	);

	server.registerTool(
		"get_note",
		{
			title: "Get a note",
			description:
				"Open one saved note by its id and return all of it. Use it when the user wants to read a specific note and you already have its id (from list_notes or create_note). If you do not have the id, call list_notes first. It changes nothing.",
			inputSchema: getNoteInput,
			outputSchema: getNoteOutput,
			annotations: readsOnly,
		},
		async (args) => {
			const result = await getNote(kv, args.id);
			if (!result.ok) return failure(result.message);
			const note = result.value;
			return {
				content: [
					{
						type: "text",
						text: `Note ${note.id} about ${note.customer}, saved ${note.createdAt}: ${note.text}`,
					},
				],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"create_note",
		{
			title: "Save a note",
			description:
				"Save a new account note about a customer, for example 'called Ali at Karachi Foods, wants a price list on Friday'. Use it when the user asks to note, log or remember something about a customer. Every call adds a separate note. Returns the new note, including its id.",
			inputSchema: createNoteInput,
			outputSchema: createNoteOutput,
			// It adds a note and never overwrites or removes one. Two identical calls make two notes,
			// so it is not safe to repeat.
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: false,
			},
		},
		async (args) => {
			const note = await createNote(kv, args);
			// Tell every client that is listening that the list of resources changed.
			options.onNotesChanged?.();
			return {
				content: [{ type: "text", text: `Saved note ${note.id} about ${note.customer}.` }],
				structuredContent: note,
			};
		},
	);

	server.registerTool(
		"delete_note",
		{
			title: "Delete a note",
			description:
				"Permanently delete one saved note by its id. Use it only when the user asks to remove a specific note. This cannot be undone. If you do not have the id, call list_notes first.",
			inputSchema: deleteNoteInput,
			outputSchema: deleteNoteOutput,
			// It destroys data, so hosts should ask the user before running it. Deleting the same note
			// again leaves the same result (no note), so the hint is that it is safe to retry.
			annotations: {
				readOnlyHint: false,
				destructiveHint: true,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async (args) => {
			const result = await deleteNote(kv, args.id);
			if (!result.ok) return failure(result.message);
			options.onNotesChanged?.();
			return {
				content: [{ type: "text", text: `Deleted note ${result.value.id}.` }],
				structuredContent: result.value,
			};
		},
	);

	// ---- resources: who chooses? The host app or the user ("attach this note"), not the model ----
	// One template covers every note. resources/list shows the newest notes, and resources/read
	// returns one note as plain text. It only reads: nothing here changes a note.
	server.registerResource(
		"note",
		new ResourceTemplate(NOTE_URI_TEMPLATE, {
			list: async () => ({ resources: await listNoteResources(kv) }),
		}),
		{
			title: "Account note",
			description: "One saved account note, read as plain text. The address is note://<id>.",
			mimeType: "text/plain",
			// A note's text never changes, but it can be deleted, and KV can lag by up to a minute.
			// So a client may reuse a read for 30 seconds. It is "private" because, from step 4,
			// what a caller may read depends on who they are, and one person's read must not
			// be handed to another by a shared cache.
			cacheHint: { ttlMs: 30_000, cacheScope: "private" },
		},
		async (uri, variables) => {
			const rawId = Array.isArray(variables.id) ? variables.id[0] : variables.id;
			// The same tight id check as the tools: a made-up address never reaches KV.
			const parsed = getNoteInput.safeParse({ id: rawId });
			if (!parsed.success) {
				throw new ResourceNotFoundError(
					uri.href,
					"That is not a note address. Use note://<id> with an id from list_notes, or pick one from the resource list.",
				);
			}
			const result = await getNote(kv, parsed.data.id);
			if (!result.ok) throw new ResourceNotFoundError(uri.href, result.message);
			return {
				contents: [{ uri: uri.href, mimeType: "text/plain", text: noteToText(result.value) }],
			};
		},
	);

	// ---- prompt: who chooses? The user, from a menu or a slash command ----
	// A prompt is a saved request. It does nothing by itself: it only puts a message in the chat,
	// and the model then uses the tools and resources above to answer it.
	server.registerPrompt(
		"summarize_notes",
		{
			title: "Summarize my notes",
			description:
				"Ask for a short summary of the saved account notes, grouped by customer, with the open follow-ups listed. Optionally limit it to one tag.",
			argsSchema: z.object({
				tag: z
					.string()
					.trim()
					.max(30)
					.optional()
					.describe("Only summarize notes with this tag, for example follow-up. Leave empty for all notes."),
			}),
		},
		({ tag }) => ({
			messages: [{ role: "user", content: { type: "text", text: summarizeNotesPrompt(tag) } }],
		}),
	);

	return server;
}

// The words the prompt puts in the chat. Kept apart so a test can check them.
export function summarizeNotesPrompt(tag?: string): string {
	const wanted = tag?.trim().toLowerCase();
	const scope = wanted
		? `Only use notes tagged "${wanted}". list_notes shows each note's tag, so skip the others. If no note has that tag, say so and do not guess.`
		: "Use all of the saved notes.";
	return [
		"Summarize my saved account notes.",
		scope,
		"Call list_notes to see them (follow nextCursor until there are no more pages), then read any note you need in full with get_note or its note:// resource.",
		"Group the summary by customer, and end with a short list of follow-ups that are still open.",
		"Keep it under 150 words. Only read: do not create, change or delete any note.",
	].join("\n");
}
