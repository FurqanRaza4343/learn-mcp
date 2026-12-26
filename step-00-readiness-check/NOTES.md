# Step 00 notes: Are You Ready? Readiness Check

Status: Done
Route: FDE Hackathon
Hours: in class n/a · at home 3 · total 3

## My tool versions

Checked on 2026-12-26 in the VS Code terminal (PowerShell on Windows 10 Pro):

| Tool | Version |
| --- | --- |
| Node.js | v24.24.0 (updated from v24.15.0, because the MCP Inspector needs 24.22.1 or later) |
| npm | 11.16.0 |
| git | 2.54.0.windows.1 |
| Cloudflare CLI (`npx cf --version`) | 1.4.0 |
| Python (used by the work-checker and practice-questions skills) | 3.15.3 |
| GitHub Desktop | installed, signed in as FurqanRaza4343 |

My fork: https://github.com/FurqanRaza4343/learn-mcp (the cloned folder is added to GitHub Desktop; `upstream` points to panaversity/learn-mcp for syncing only, and I never open a pull request to it).

## The seven checks

I took each test on 2026-12-26 with Claude's help: Claude ran the commands on my computer and explained each answer, and I read the explanations. I did not read the book lessons for these checks.

| Check | Passed? | What I read |
| --- | --- | --- |
| 1. Git and GitHub | Yes, by doing it: add my fork in GitHub Desktop, read the diff, commit, tag `step-00-done`, push | Claude's explanation in the chat, no book section |
| 2. The terminal | Yes | Claude's explanation in the chat, no book section |
| 3. Reading TypeScript | Yes | Claude's explanation in the chat, no book section |
| 4. HTTP, JSON and APIs | Yes | Claude's explanation in the chat, no book section |
| 5. SQL basics | Yes | Claude's explanation in the chat, no book section |
| 6. Keeping secrets safe | Yes | Claude's explanation in the chat, no book section |
| 7. Working with Claude in a Claude project | Yes, in Claude Code in VS Code (the fallback), not in a Claude project | Claude's explanation in the chat, no book section |

## My answers to the tests

1. **Git and GitHub.** I add my own fork (`FurqanRaza4343/learn-mcp`) in GitHub Desktop with **File → Add local repository…**, because the folder is already cloned. I never add Panaversity's repo, because I can't push to it and I must not open pull requests to it. In **Changes** I read the diff, then commit with the summary `step-00: readiness check`. In **History** I right-click the commit, choose **Create Tag…**, name it `step-00-done`, and click **Push origin**. Then I check the commit and the tag on my fork's GitHub page.
2. **The terminal.** I set `$env:STOCKROOM_ENV = "dev"` and `echo` printed `dev`. The saved user environment is empty, so a new window prints nothing: the variable lived only in that one terminal, and a new window starts fresh from the saved settings.
3. **Reading TypeScript.** (1) `checkStock({ sku: "A-1", quantity: 2.5 }, url)` returns `{ ok: false, message: "sku and a positive whole quantity are required" }`, because `int()` rejects 2.5, so validation fails before any request is sent. (2) `await` is there because `fetch` returns a promise, and the next line needs the response. (3) A 404 returns `{ ok: false, message: "Stock service answered 404" }`, because `res.ok` is false for any status outside 200 to 299.
4. **HTTP, JSON and APIs.** `curl.exe -i https://api.github.com/repos/panaversity/learn-mcp` gave status `200 OK`, `Content-Type: application/json; charset=utf-8` and `"default_branch": "main"`. A repo that doesn't exist gave `HTTP 404`. On Windows I type `curl.exe`, because `curl` in PowerShell is a different command.
5. **SQL basics.** The query returns one row: `Karachi Foods | 500`. `WHERE o.total > 100` removes order 12 (total 50) before `GROUP BY` adds the rows up, so Lahore Traders has no rows left and doesn't appear, and Karachi Foods adds 300 + 200. `orders.customer_id` is a foreign key that points at the primary key `customers.id`.
6. **Keeping secrets safe.** `.gitignore` line 12 ignores `.dev.vars` (I checked with `git check-ignore -v`) and line 14 keeps `.dev.vars.example` committed. A Worker reads `NEON_URL` locally from `.dev.vars` and in production from a secret set with `cf workers secrets update NEON_URL`. If I pushed a real key to my public fork, I rotate it first (make a new key, revoke the old one), because deleting the commit isn't enough.
7. **Working with Claude.** I work in Claude Code in VS Code with the repo root open, which is the Code-tab fallback. The repo's `CLAUDE.md` and `AGENTS.md` tell Claude never to commit or push, so I read every diff and commit in GitHub Desktop myself. Claude gave me a plan before it changed anything, and I approved or refused it. The `build-mcp-server` skill's table says a server that Claude and ChatGPT reach over the internet is a remote HTTP server. This session also lists connectors the bootcamp doesn't need (Gmail, Google Drive, Calendar, Sheets, Microsoft 365 and a Chrome extension), so I should check my connector settings and keep only what each step needs.

## Setup problems I met

- The C: drive was almost full (about 60 MB free), so `npx cf --version` printed `ENOSPC: no space left on device` while it unpacked the package. I cleared npm's cache with `npm cache clean --force` (about 1.7 GB) and freed more space on C: (about 8.7 GB free now), and `cf` then printed 1.4.0. npm's cache refills, so I keep an eye on the free space before each `npm install`.
- The two bootcamp skills' self-tests fail on Windows. `work-checker` passes 37 of 38 tests: it can't start `npm` with `--run`, so I run `npm run typecheck` and `npm test` by hand. `practice-questions` stops at a test about Claude-written mocks (a file-path problem on Windows). Everything else in them works.

## Reflection

- What I learned: How basic SQL works: a `SELECT` with `JOIN`, `WHERE` and `GROUP BY`, where `WHERE` filters rows before `GROUP BY` adds them up, and what a primary key and a foreign key are. How Git works: a commit saves a checked set of changes, a diff shows what changed, a tag is a fixed name on one commit, and a push sends commits and tags to my fork. And how to do all of that in GitHub Desktop: add my cloned fork, read the diff in Changes, commit, create a tag in History, and Push origin.
- What was hard, and how I got past it: I wasn't sure whether to add my fork or Panaversity's repo in GitHub Desktop, and my C: drive ran out of space. I got past the first by checking that `origin` points to my fork, and the second by clearing npm's cache and freeing space on C:.
- What I will learn next on my own: How a minimal remote MCP server is built, deployed and tested (Step 01), and how to read its requests and responses in the MCP Inspector.
