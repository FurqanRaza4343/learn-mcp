# Lesson progress (my bookmark, not graded)

**Step:** 03, Resources and prompts: finished and checked; waiting for my commit and tag.
**Done so far:** steps 00, 01 and 02 are tagged and pushed. Step 03 is live at
`https://learn-mcp-step-03.learn-mcp-with-furqan.workers.dev/mcp`: `note://{id}` resource, `summarize_notes`
prompt, optional note `tag`, list-changed notification. Typecheck ok, 38 tests pass. Tested in Claude
(resource and prompt) and ChatGPT (tools; its menu shows no resources or prompts). `NOTES.md` is complete.

**Next:** commit step 03 and `LESSON-PROGRESS.md` in GitHub Desktop, tag `step-03-done`, push. Then
start a new session in this folder and say hi: step 04 (sign-in with Better Auth and D1) opens by itself.
Step 04 needs a new D1 database (free plan allows 10) and has a project defence at its end.

**Ideas to check again:**
- Tools are chosen by the model, resources by the app or user, prompts by the user.
- The list-changed notification only reaches clients with an open stream on the same handler.
- A model can answer from its own memory and never call my tool. Check the server's record.
- Stateless means the server code keeps nothing; the notes live in KV, a separate store.
- Run npm commands from inside the step folder, not the repo root.
