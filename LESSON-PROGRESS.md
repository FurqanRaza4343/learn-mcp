# Lesson progress (my bookmark, not graded)

**Step:** 04, Auth with Better Auth and D1 (`step-04-auth/`), deployed, now connecting Claude and ChatGPT.
**Done so far:** steps 00 to 03 are tagged and pushed. Step 04 is live at
`https://learn-mcp-step-04.learn-mcp-with-furqan.workers.dev/mcp` (sign-in is e-mail + password, not GitHub).
Per-user notes, admin-only `list_company_members`, 118 tests pass, remote D1 migrated. A small hardening
(`client_credentials` off) is done locally and still to be redeployed with my yes.

**Next:** commit + tag `step-04-done` + push (mine, in GitHub Desktop). Step 04 is finished except:
(1) defence video for step 04 (mine, own voice, under 5 min, its own link in NOTES.md, one tool end to end,
one tenant-isolation decision, one change I made): record it later together with step 08's, two separate
videos, before 17 Jan 2027; (2) redeploy (`client_credentials` off) with my yes; (3) delete the Better Auth
Infra keys I pasted; sync my fork with upstream. Then start a new session for step 05 and say hi.

**Ideas to check again:**
- The company and user come only from the verified token, never from a tool argument.
- The role is read from the database on every request, so a demotion works on the next call.
- A model can answer from its own memory and never call my tool. Check the server's record.
- Run npm commands from inside the step folder, not the repo root.
