# Step 03 notes: Resources and Prompts

Live server: https://learn-mcp-step-03.learn-mcp-with-furqan.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 2 · at home 1 · total 3

## What I built and how to run it

In this step the notes server from step 02 got the other two MCP primitives. Besides the four tools, it now offers every note as a **resource** (`note://<id>`, read as plain text), it tells listening clients when the list of notes changes, and it has one **prompt**, `summarize_notes`. To make the prompt useful, a note can now carry an optional `tag` such as `follow-up`.

- Tools (unchanged in purpose): `list_notes`, `get_note`, `create_note` (now with an optional `tag`), `delete_note`.
- Resources: a resource template `note://{id}`. `resources/list` shows the 50 newest notes, `resources/read` returns one note (customer, saved time, tag, text). A read can be reused by the client for 30 seconds (`ttlMs`), for that client only (`cacheScope: "private"`).
- Prompt: `summarize_notes`, with one optional argument, `tag`. It puts one message in the chat that tells the model to call `list_notes`, read notes with `get_note` or the `note://` resource, group them by customer, list open follow-ups, and change nothing.
- Notification: `create_note` and `delete_note` call `handler.notify.resourcesChanged()`.
- Storage: its own KV namespace, `learn-mcp-step-03-notes`, bound as `NOTES`. It is never shared with step 02.

Commands, from the `step-03-resources-and-prompts/` folder:

- `npm install` installs the packages.
- `npm run dev` starts the server locally at `http://localhost:5173/mcp`.
- `npm run typecheck` and `npm test` check the code and run the 38 tests.
- `npm run deploy` publishes it to Cloudflare Workers.

## Tool, resource or prompt?

| Feature | What it is | Why | Who decides to use it |
| --- | --- | --- | --- |
| `create_note` | Tool | It changes data. Only a tool may do that, and the model should be able to save a note the moment the user says "note this". | The model |
| `delete_note` | Tool | It destroys data, so it carries `destructiveHint` and hosts can ask first. | The model |
| `list_notes` | Tool | The model has to find a note itself, with a limit and a cursor it chooses. | The model |
| `get_note` | Tool | The model reads one note by an id it got from `list_notes`. | The model |
| `note://{id}` | Resource | A note is plain content a person may want to attach to the chat ("use this note"), without the model deciding to fetch it. | The app or the user |
| `summarize_notes` | Prompt | It is a saved request the user starts from a menu. It does nothing on its own. | The user |

Should anything move? No. The notes tools stay tools, because some clients show no resources or prompts at all, and then the tools are the only way in. The resource does not replace `get_note`: it is a second way to the same data for clients that can attach resources. Nothing should become a prompt either: a prompt cannot change data and the model never starts one.

## Why prompts are rarely used today, and how a skill differs

A prompt is still part of the spec, but it needs a person to find it in a menu and fill in its arguments, and many clients show no prompt menu or hide it. The model cannot choose a prompt by itself, so a prompt never helps when the user just types a request in their own words.

A skill served over MCP (step 10) works the other way round:

- **Who picks it:** the model. It reads the skill's short description and decides whether it fits the request.
- **When it loads:** only when needed. The description is always visible, and the full instructions are read when the model decides to use them, so they cost nothing the rest of the time.
- **Why it travels better across clients:** it does not depend on a menu. Any client whose model can read a resource or call a tool can use it, and the same skill reaches every client that supports skills.

So `summarize_notes` is here to learn the primitive. For a real reusable procedure I would write a skill.

## How the list-changed notification works, and how I watched it

When a note is created or deleted, the server calls `handler.notify.resourcesChanged()`. The handler is built once, when the Worker starts, and holds no request data, so this is safe.

The notification is only delivered to clients that keep a `subscriptions/listen` stream open on the same running copy of the Worker (the same handler). A client connected to another copy hears nothing, and a client that never opens a stream does not either. That is fine for this step, because a client that missed it still sees the change the next time it calls `resources/list`. Anything that must not be missed (a job, an approval) will use a real queue or event system in later steps, not this.

I watched it with two curl commands against `npm run dev`:

1. Curl 1 sent `subscriptions/listen` with `{"notifications":{"resourcesListChanged":true}}` and stayed connected. The server first answered `notifications/subscriptions/acknowledged`.
2. Curl 2 called `create_note`. A moment later the open stream received `notifications/resources/list_changed`.

## How I tested

- `npm run typecheck` ends with exit 0, and `npm test` passes all 38 tests: the 21 from step 02 plus 17 new ones for tags, resources and the prompt.
- To check that the new tests catch mistakes, I broke the code on purpose (the cache scope set to `public`, and the Tag line removed from the note text). Two tests failed, and I put the code back.
- The tests cover: the resource template, an empty and a full `resources/list` (newest first), `resources/read` with the same facts as `get_note`, the cache hint, a missing note, a made-up address, an address outside the template, the prompt with, without and with an empty tag, and that the prompt changes nothing.

## How I tested it in Claude and ChatGPT

- **Claude, tools.** In a new chat with the step 03 connector, Claude called `create_note` twice (Ali at Karachi Foods, tag `follow-up`, and Sara at Lahore Mart, tag `urgent`). See `claude-tools.png`.
- **Claude, resource.** In the `+` menu under Plugins, Claude lists the server's resource template as "Account note". I attached the note about Ali, asked "What does this note say?", and Claude showed `Read Ali__Karachi_Foods__2026-12-31` and answered from the note's text. See `claude.png`.
- **Claude, prompt.** The same menu lists the prompt as "Summarize my notes". Claude opened an "Enter prompt inputs" box with the optional Tag field, I typed `follow-up`, and the prompt arrived as a 5-line text attachment. Claude then used the server's tools ("Used learn-mcp-step3") and summarized only the notes tagged `follow-up` (2 of 4). It skipped the two `urgent` Lahore Mart notes and said it had not changed anything, as the prompt asked. See `claude.png` and `claude-2.png`.
- **ChatGPT, tools.** In ChatGPT, both notes were saved through the server with `create_note` (`chatgpt-tools.png`). In a new chat I then asked it to list my notes (`chatgpt-2.png`), to read the notes about Ali in full (`chatgpt-3.png`), and to summarize the notes tagged `follow-up` without changing anything (`chatgpt.png`). It used the server each time, found the 2 `follow-up` notes and the 2 `urgent` ones, and said that nothing was created, changed or deleted.
- **ChatGPT, resources and prompts.** ChatGPT's menu did not show the server's resource ("Account note") or its prompt ("Summarize my notes"); only the tools worked. So I typed the prompt's request in my own words (the third question above) instead of using the prompt. In ChatGPT the tools are the only way in, which is why `list_notes` and `get_note` stay tools, even though notes are also resources. I did not use the MCP Inspector, because Claude showed both features.
- **Server record.** After the chat tests I called `list_notes` and `resources/list` on the live server. It held exactly four notes, two from each client, all tagged, and the ids in the ChatGPT screenshot matched the server's. After ChatGPT's read-only questions the four notes were the same. Step 02's server still held only its one old note, so both apps used step 03. `evidence-resources-prompts.txt` is the server's own answer to `resources/list`, `resources/read` and `prompts/get`, taken with HTTP requests (it is not a screenshot of an app).
- I asked Claude Code to click through the Claude resource and prompt run in my browser and to save `claude.png` and `claude-2.png` (cropped so that only the chat shows). The run is real, and the server's record agrees with it.

## My decisions

- The README's prompt takes a `tag`, but the step 02 notes had none. I let Claude decide, and it added an optional `tag` to notes (lowercase letters, digits and dashes, up to 30 characters). The other choice was to filter the prompt by customer. A note without a tag is still valid.
- The resource list shows only the 50 newest notes. A person picks from a menu, so a short newest-first page is enough, and `list_notes` with a cursor remains for the full list.

## Practice

Practice: 1 C, 2 C, 3 D, 4 B, 5 A, 6 C, 7 B, 8 D, 9 A, 10 A, 11 B, 12 D, 13 B, 14 C, 15 A

## Reflection

- What I learned: I learned the difference between a tool, a resource and a prompt. The model chooses a tool, the app or the user chooses a resource, and the user chooses a prompt.
- What was hard, and how I got past it: English and the scenario-based practice questions were hard for me. I still answered all 15 practice questions.
- What I will learn next on my own: I want to read my server's TypeScript code line by line until I understand it.
