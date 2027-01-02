# Lesson progress (my bookmark, not graded)

**Step:** 07, Multi-tenancy (`step-07-multi-tenancy/`), opened 2027-01-02.
**Done so far:** steps 00 to 06 committed and tagged (step 05's tag is spelled `Step-05-done`: fix to `step-05-done`).

**Next:** step 07 built, deployed and tested in both clients. Teacher talk (question 1 of 3), then I commit,
tag `step-07-done`, push.
Check again at instruction 4: the update anomaly (one of Ali's rows changed, which city is true?).
Check again: primary key with line_no; copy on purpose vs one fact in one place; zero rows is a true answer; SQL parameters.

**Still open from step 04:** defence video (own voice, record with step 08's, two videos); redeploy
(`client_credentials` off) with my yes, if not done; delete the Better Auth Infra keys I pasted; sync my
fork with upstream.

**Ideas to check again:**
- The company and user come only from the verified token, never from a tool argument.
- The role is read from the database on every request, so a demotion works on the next call.
- A model can answer from its own memory and never call my tool. Check the server's record.
- Run npm commands from inside the step folder, not the repo root.
