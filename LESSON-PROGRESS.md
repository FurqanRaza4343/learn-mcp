# Lesson progress (my bookmark, not graded)

**Step:** 06, Production data tools on Neon (`step-06-neon-production/`), not started.
**Done so far:** steps 00 to 05 are tagged `step-NN-done`.

**Next:** step 05 finished: commit, tag `step-05-done`, push (mine). Then step 06 (Hyperdrive, write tools, row-level security) in a new session.
Check again at instruction 4: the update anomaly (one of Ali's rows changed, which city is true?).
Check again: primary key with line_no; copy on purpose vs one fact in one place; zero rows is a true answer; SQL parameters.

**Still open from step 04 (before 17 Jan 2027):** defence video (own voice, record with step 08's, two
videos); redeploy (`client_credentials` off) with my yes, if not done; delete the Better Auth Infra keys
I pasted; sync my fork with upstream.

**Ideas to check again:**
- The company and user come only from the verified token, never from a tool argument.
- The role is read from the database on every request, so a demotion works on the next call.
- A model can answer from its own memory and never call my tool. Check the server's record.
- Run npm commands from inside the step folder, not the repo root.
