# Step 02 notes: Designing Good Tools

Live server: https://learn-mcp-step-02.learn-mcp-with-furqan.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 2 · at home 1 · total 3

## What I built and how to run it

In this step I changed the demo server into a small notes server for Stockroom. The model can save a note about a customer, list the notes, read one note and delete one. The notes are kept in KV, a store outside the Worker, so every copy of the Worker sees the same notes. I also wrote a deliberately bad tool next to the good one and compared them (`COMPARISON.md`), and I tested the tools in Claude and in ChatGPT.

The server now has four notes tools, stored in a Workers KV namespace (`learn-mcp-step-02-notes`, bound as `NOTES`): `list_notes`, `get_note`, `create_note` and `delete_note`. A note has a customer and a text, and the server gives it an id.

Commands, from the `step-02-tool-design/` folder:

- `npm install` installs the packages.
- `npm run dev` starts the server locally at `http://localhost:5173/mcp`.
- `npm run typecheck` and `npm test` check the code and run the 21 tests.
- `npm run deploy` publishes it to Cloudflare Workers.

## My decisions

- I decided that `create_note` should take the customer (for example "Ali, Karachi Foods") and the details of the call (for example that he wants a price list by Friday), each with its own description.
- Claude proposed that the server, not the model, creates each note's id, because one customer can have many notes. I went ahead with that.
- I deployed the step myself from the terminal. My first try failed because I was in the repo's root folder, where there is no `package.json`. In the step folder it worked.
- My first Claude and ChatGPT screenshots showed the apps using their own Memory, not my tools, so I did not use them as proof. I tested again in new chats and kept those screenshots instead.

## How I tested tool selection

I used five prompts without naming a tool. 1: "I just got off the phone with Ali at Karachi Foods. He wants a price list by Friday. Please keep a note of that." 2: "Also, Sara at Lahore Mart asked for a call back next week. Jot that down." 3: "What notes do I have so far?" 4: "Show me everything I wrote about Ali." 5: "Remove the note about Sara, I already called her."

- **Claude, first try.** It answered from its own Memory and the server's KV stayed empty. The chat had been opened before the connector showed the four new tools, so it still had the old tool list.
- **Claude, new chat.** It used `create_note` twice, then `list_notes`, `get_note` and `delete_note`, one for each prompt. See `claude.png` and `claude-2.png`.
- **ChatGPT, first try.** It also answered from its own Memory, no tool call showed, and KV stayed empty.
- **ChatGPT, second try.** I selected the plugin, and the first prompt began "use my learn-mcp server and then". It saved, showed and deleted the notes through the server. See `chatgpt.png` and `chatgpt-2.png`.
- After each good run I called `list_notes` on the live server. It held exactly the note the client reported, and the ids in the screenshots matched the server's.

## Practice

Practice: 1 C, 2 B, 3 A, 4 C, 5 B, 6 D, 7 C, 8 B, 9 A, 10 A, 11 B, 12 B, 13 C, 14 A, 15 A

## Reflection

- What I learned: I learned what KV is. The notes are kept in a store outside the Worker, so every copy of the Worker sees the same notes.
- What was hard, and how I got past it: English and the scenario-based practice questions were hard for me. I answered all 15 practice questions, and Claude explained the ideas to me in Roman Urdu.
- What I will learn next on my own: I want to read my server's TypeScript code line by line until I understand it.
