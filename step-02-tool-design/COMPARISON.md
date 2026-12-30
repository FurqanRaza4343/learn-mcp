# A bad tool and a good tool, side by side

The bad version is in [src/bad-design.ts](src/bad-design.ts). The good version is `create_note` in
[src/server.ts](src/server.ts) and [src/notes.ts](src/notes.ts). The bad one is never registered on the server.

| | Bad (`do_it`) | Good (`create_note`) |
| --- | --- | --- |
| Name | `do_it`: says nothing | `create_note`: a verb and the thing, in the words a user would use |
| Description | Empty | Says what it does, when to use it, that each call adds a separate note, and what it returns |
| Input | One field, `data`, that accepts anything | `customer` (1 to 100 characters) and `text` (1 to 500), each with its own description and an example |
| Limits | None: an empty value or a huge one is accepted | Empty values and too-long values are refused before anything is saved |
| Result | The text `ok` | A short sentence plus structured content with the new note, including its id |
| Annotations | None | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`: it adds data, never overwrites, and repeating it adds another note |
| Storage key | A random key with no prefix, so `list_notes` can never find it | `note:` plus an id that sorts newest first |

## Why the good version should be called correctly more often

1. **The model chooses from the words.** With a name and description that use the user's own words
   ("note", "customer", "remember"), a request like "log that Ali wants a price list on Friday" matches
   `create_note`. Nothing in `do_it` matches anything.
2. **The model fills the arguments from the schema.** `customer` and `text` tell it exactly what to send. With
   `data` it has to invent a shape, and different calls will use different shapes.
3. **The result lets the next call happen.** The good tool returns the id, so the model can later call
   `get_note` or `delete_note` on that very note. The bad tool returns `ok` and the note is lost to the model.
4. **The host can be careful.** Annotations let the host ask before a destructive tool runs. The bad tool
   gives it nothing to go on.

## What this file does not prove

"Called correctly more often" is what the design should give us, not something measured here. Instruction 7
tests it: five realistic prompts in Claude and in ChatGPT, written without naming a tool, and a note of which
tool each one picked.
