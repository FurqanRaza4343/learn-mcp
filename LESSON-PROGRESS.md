# Lesson progress (my bookmark, not graded)

**Step:** 03, Resources and prompts (`step-03-resources-and-prompts/`), not started yet.
**Done so far:** steps 00 and 01 are tagged. Step 02 is finished: the four notes tools are live at
`https://learn-mcp-step-02.learn-mcp-with-furqan.workers.dev/mcp`, tested in Claude and ChatGPT, with
`NOTES.md` and four screenshots. It is complete once I commit and tag `step-02-done` and push.

**Next:** open a new session in this folder and say hi. The teacher opens step 03 by itself.
Step 03 copies the step 02 code into its own folder, so a new KV namespace is needed (with my yes).

**Ideas to check again:**
- Stateless means the server code keeps nothing; the notes live in KV, a separate store.
- A model can answer from its own memory and never call my tool. Check the server's record.
- A description says when to use a tool and when to use its sibling, not only what it returns.
- KV is eventually consistent: a change can take up to a minute to show in another region.
- Run npm commands from inside the step folder, not the repo root.
- Step 00 reflection: rewrite it in my own words (optional, step 00 is not graded).
