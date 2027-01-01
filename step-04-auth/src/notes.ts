import { z } from "zod";

// One Zod schema per tool input and output: it gives the TypeScript type, the runtime check
// and the JSON Schema that the model reads, so the three can never disagree.
//
// The notes live in Workers KV, which is a key-value store: a key points to a value (the note as
// JSON). KV is shared by every copy of the Worker, so a note saved through one copy can be read
// through another. Nothing is kept in the Worker's memory.
//
// From step 4 every note belongs to one user inside one company, and the key says so:
//
//     org:<orgId>:user:<userId>:note:<noteId>
//
// Every function below takes a NoteScope and builds the key from it. There is no way to ask for a
// note by its id alone, so one user's tools can never reach another user's notes, even with a
// correct id. The scope is made from the verified token (src/identity.ts), never from tool input.

const PREVIEW_LENGTH = 80;

// Who the notes belong to. Both values come from the verified access token.
export type NoteScope = { orgId: string; userId: string };

// Better Auth ids are letters and digits. Anything else (above all a ":") could make one user's
// key prefix match another's, so it is refused before it reaches a key.
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

export function notePrefix(scope: NoteScope): string {
	if (!SEGMENT.test(scope.orgId) || !SEGMENT.test(scope.userId)) {
		throw new Error("Refusing to build a notes key from an unexpected company or user id.");
	}
	return `org:${scope.orgId}:user:${scope.userId}:note:`;
}

// An id looks like "2k3j9x1ab7q-3f9a": 11 base-36 characters, a dash and 4 hex characters.
// The tight pattern rejects a made-up or mistyped id before it touches the database.
const ID_PATTERN = /^[0-9a-z]{11}-[0-9a-f]{4}$/;

const noteId = z
	.string()
	.trim()
	.regex(ID_PATTERN, "That is not a note id. Real ids come from list_notes or create_note.")
	.describe("The id of one note, exactly as list_notes or create_note returned it.");

// ---- the note itself -------------------------------------------------------------------

export const noteSchema = z.object({
	id: z.string().describe("The note's id. Use it with get_note or delete_note."),
	customer: z.string().describe("Who the note is about, for example 'Ali, Karachi Foods'."),
	text: z.string().describe("What happened or what was asked."),
	// Optional, so a note without a tag (or one saved before tags existed) is still a valid note.
	tag: z.string().optional().describe("A short label that groups notes, for example 'follow-up'. Absent if the note has none."),
	createdAt: z.string().describe("When the note was saved, in ISO 8601 form (UTC)."),
});
export type Note = z.infer<typeof noteSchema>;

// ---- create_note ---------------------------------------------------------------------

// A tag is a short lowercase label such as "follow-up" or "urgent". The tight pattern keeps
// "Follow-Up", "follow up" and "followup" from becoming three different groups.
const tagInput = z
	.string()
	.trim()
	.min(1)
	.max(30)
	.regex(/^[a-z0-9][a-z0-9-]*$/, "A tag is lowercase letters, digits and dashes, for example 'follow-up'.");

export const createNoteInput = z.object({
	customer: z
		.string()
		.trim()
		.min(1)
		.max(100)
		.describe("Who the note is about: the contact and, if known, their company, for example 'Ali, Karachi Foods'."),
	text: z
		.string()
		.trim()
		.min(1)
		.max(500)
		.describe("What happened or what was asked, in one or two sentences, for example 'Wants a price list on Friday.'"),
	tag: tagInput
		.optional()
		.describe("Optional short label to group notes, such as 'follow-up' or 'urgent'. Leave it out if the user gave none."),
});
export const createNoteOutput = noteSchema;

// ---- list_notes ----------------------------------------------------------------------

export const listNotesInput = z.object({
	limit: z
		.number()
		.int()
		.min(1)
		.max(50)
		.default(20)
		.describe("The most notes to return. Defaults to 20."),
	cursor: z
		.string()
		.trim()
		.min(1)
		.max(500)
		.optional()
		.describe("Leave out to start from the newest note. To get the next page, pass the nextCursor of the previous result."),
});

const noteSummary = z.object({
	id: z.string().describe("The note's id. Pass it to get_note to read the whole note."),
	customer: z.string().describe("Who the note is about."),
	tag: z.string().optional().describe("The note's tag, if it has one."),
	createdAt: z.string().describe("When the note was saved, in ISO 8601 form (UTC)."),
	preview: z.string().describe("The start of the note's text. Longer notes end with an ellipsis."),
});

export const listNotesOutput = z.object({
	notes: z.array(noteSummary).describe("The notes on this page, newest first."),
	nextCursor: z
		.string()
		.optional()
		.describe("Only present when more notes exist. Pass it as cursor to get the next page."),
});

// ---- get_note and delete_note --------------------------------------------------------

export const getNoteInput = z.object({ id: noteId });
export const getNoteOutput = noteSchema;

export const deleteNoteInput = z.object({ id: noteId });
export const deleteNoteOutput = z.object({
	id: z.string().describe("The id of the note that was deleted."),
	deleted: z.literal(true).describe("Always true: the note no longer exists."),
});

// ---- helpers -------------------------------------------------------------------------

// A tool either gives a value or a message telling the model what to do next. Returning the
// message (instead of throwing) lets the tool answer with isError, which the model can read.
export type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const keyFor = (scope: NoteScope, id: string) => `${notePrefix(scope)}${id}`;

// KV lists keys in alphabetical order. To get the newest note first, the id starts with
// (a huge number minus the time), written with a fixed width: a later time gives a smaller
// number, so it sorts earlier. The 4 random hex characters tell two notes from the same
// millisecond apart.
export function newNoteId(now: number = Date.now()): string {
	const reversedTime = (Number.MAX_SAFE_INTEGER - now).toString(36).padStart(11, "0");
	const randomBytes = crypto.getRandomValues(new Uint8Array(2));
	const suffix = Array.from(randomBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
	return `${reversedTime}-${suffix}`;
}

// Whatever KV holds is data, not a promise: check it before using it.
function readNote(raw: unknown): Note | null {
	const parsed = noteSchema.safeParse(raw);
	return parsed.success ? parsed.data : null;
}

function makePreview(text: string): string {
	const characters = Array.from(text);
	return characters.length > PREVIEW_LENGTH
		? `${characters.slice(0, PREVIEW_LENGTH - 1).join("")}…`
		: text;
}

const notFound = (id: string): { ok: false; message: string } => ({
	ok: false,
	message: `No note with id "${id}". Call list_notes to see the ids that exist.`,
});

// ---- the four jobs, each taking the KV namespace as an argument (so a test can pass its own) ----

export async function createNote(
	kv: KVNamespace,
	scope: NoteScope,
	{ customer, text, tag }: z.infer<typeof createNoteInput>,
	now: number = Date.now(),
): Promise<Note> {
	const note: Note = {
		id: newNoteId(now),
		customer,
		text,
		// Leave the field out when there is no tag, instead of storing "tag": undefined.
		...(tag === undefined ? {} : { tag }),
		createdAt: new Date(now).toISOString(),
	};
	await kv.put(keyFor(scope, note.id), JSON.stringify(note));
	return note;
}

export async function getNote(kv: KVNamespace, scope: NoteScope, id: string): Promise<Result<Note>> {
	const note = readNote(await kv.get(keyFor(scope, id), { type: "json" }));
	return note ? { ok: true, value: note } : notFound(id);
}

export async function deleteNote(
	kv: KVNamespace,
	scope: NoteScope,
	id: string,
): Promise<Result<z.infer<typeof deleteNoteOutput>>> {
	// KV deletes a missing key without complaint, so check first: a wrong id should be an error.
	if (!readNote(await kv.get(keyFor(scope, id), { type: "json" }))) return notFound(id);
	await kv.delete(keyFor(scope, id));
	return { ok: true, value: { id, deleted: true } };
}

export async function listNotes(
	kv: KVNamespace,
	scope: NoteScope,
	{ limit, cursor }: z.infer<typeof listNotesInput>,
): Promise<Result<z.infer<typeof listNotesOutput>>> {
	let page: KVNamespaceListResult<unknown, string>;
	try {
		// The prefix is the whole fence: only this user's keys can come back.
		page = await kv.list({ prefix: notePrefix(scope), limit, cursor });
	} catch {
		// Only a made-up cursor can fail here. Say how to recover instead of throwing.
		return {
			ok: false,
			message: "That cursor is not valid. Leave cursor out to start again from the newest note.",
		};
	}

	const keys = page.keys.map((key) => key.name);
	// One request for all the values on the page (KV allows up to 100 keys at once).
	const values = keys.length > 0 ? await kv.get(keys, { type: "json" }) : new Map();

	const notes = keys.flatMap((key) => {
		const note = readNote(values.get(key));
		return note
			? [
					{
						id: note.id,
						customer: note.customer,
						...(note.tag === undefined ? {} : { tag: note.tag }),
						createdAt: note.createdAt,
						preview: makePreview(note.text),
					},
				]
			: [];
	});

	return {
		ok: true,
		value: page.list_complete ? { notes } : { notes, nextCursor: page.cursor },
	};
}

// ---- resources: the same notes, read by URI instead of called as a tool ----------------------

// A note's address as a resource. The id in it is the same id the tools use.
export const NOTE_URI_PREFIX = "note://";
export const noteUri = (id: string) => `${NOTE_URI_PREFIX}${id}`;
export const NOTE_URI_TEMPLATE = `${NOTE_URI_PREFIX}{id}`;

// How many notes the resource list shows. A host lists resources to let a person pick one, so a
// short, newest-first page is enough: the person is not meant to scroll through hundreds.
const RESOURCE_LIST_LIMIT = 50;

// The text a host attaches to the conversation when the user picks a note. Plain text, so any
// client can show it and the model can read it without parsing anything.
export function noteToText(note: Note): string {
	return [
		`Customer: ${note.customer}`,
		`Saved: ${note.createdAt}`,
		...(note.tag === undefined ? [] : [`Tag: ${note.tag}`]),
		`Note: ${note.text}`,
	].join("\n");
}

// What resources/list returns: one entry per note, with a short name a person can recognise.
export async function listNoteResources(kv: KVNamespace, scope: NoteScope) {
	const result = await listNotes(kv, scope, { limit: RESOURCE_LIST_LIMIT });
	if (!result.ok) return [];
	return result.value.notes.map((note) => ({
		uri: noteUri(note.id),
		name: `${note.customer}, ${note.createdAt.slice(0, 10)}`,
		description: note.preview,
		mimeType: "text/plain",
	}));
}
