import { z } from "zod";

// A DELIBERATELY BAD tool, kept only to compare with create_note in COMPARISON.md.
// It is never registered on the server and nothing imports it. Do not copy it.
//
// Every line marked BAD is something that makes a model call the tool wrongly, or not at all.
export const badCreateNote = {
	// BAD: the name says nothing, so a model searching for "save a note" will never find it.
	name: "do_it",
	title: "Do",
	// BAD: no description, so the model has nothing to decide with.
	description: "",
	// BAD: one field called "data" that accepts anything. The model must guess what to send, and
	// nothing stops an empty value, a 5 MB value or an object instead of text.
	inputSchema: z.object({ data: z.unknown() }),
	// BAD: no annotations, so a host cannot tell this writes data.
	async run(kv: KVNamespace, { data }: { data: unknown }) {
		// BAD: a random key with no "note:" prefix, so list_notes could never find this note again.
		await kv.put(crypto.randomUUID(), JSON.stringify(data));
		// BAD: a bare "ok". The model does not learn the id, so it can never read or delete the note.
		return { content: [{ type: "text" as const, text: "ok" }] };
	},
};
