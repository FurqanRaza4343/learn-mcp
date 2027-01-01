# Step 04 notes: Auth with Better Auth and D1

Live server: https://learn-mcp-step-04.learn-mcp-with-furqan.workers.dev/mcp
Route: FDE Hackathon
Hours: in class 2 · at home 2 · total 4
Defence video: <add the link to your own recording here>

## What I built and how to run it

In this step the notes server from step 03 got **sign-in**. A caller who has not signed in now gets `401` and a `WWW-Authenticate` header that tells Claude or ChatGPT where to sign in. After sign-in every call carries a verified token, and the server uses it to find out who the caller is, which company they belong to and what their role is.

- **Sign-in method:** e-mail and password (minimum 10 characters), stored only as a salted hash. GitHub sign-in was tried first and then removed, see "My decisions".
- **Auth server:** Better Auth 1.7.32 inside the same Worker, with Cloudflare D1 (`learn-mcp-step-04-auth`) as its database. Plugins: `mcp()` (the OAuth server), `cimd()` (Client ID Metadata Documents, how ChatGPT and Claude identify themselves), `jwt()` and `organization()` (companies and roles).
- **Companies and roles:** a user's first sign-in creates a personal company and makes them its `admin`. The company is put into the access token as the `org_id` claim when the user connects.
- **Protected `/mcp`:** `requireMcpAuth` checks signature, issuer, audience and expiry, and requires the `azp` claim. The caller (`userId`, `orgId`, `role`) is built once per request in `src/identity.ts`. The role is read from the `member` table on **every** request, so a demotion or removal works on the next call.
- **Per-user notes:** every KV key is `org:<orgId>:user:<userId>:note:<id>` and listing uses only that prefix. No tool, resource or prompt takes a company or user id as input.
- **New admin-only tool:** `list_company_members` returns the company name and its members. A member gets a clear `403 Forbidden` error.
- **Storage:** its own KV namespace `learn-mcp-step-04-notes` (binding `NOTES`) and its own D1 database (binding `DB`). Nothing is shared with step 03.

Commands, from the `step-04-auth/` folder:

- `npm install` installs the packages.
- Create `.dev.vars` once (it is git-ignored) with the one-line command in `.dev.vars.example`, which writes a random `BETTER_AUTH_SECRET`.
- `npm run dev` starts the server locally at `http://localhost:5173/mcp`.
- `npm run typecheck` and `npm test` check the code and run the 118 tests.
- `npx cf deploy --secrets-file .dev.vars` publishes it (the secret is uploaded with the version and never printed).

## My decisions

- **Sign-in method.** Claude first set up GitHub sign-in. I asked to remove it and use e-mail and password instead. The result is that the step needs no GitHub OAuth app and no GitHub secrets, and a learner can sign up with nothing but an e-mail address. The cost is that we now store password hashes ourselves and must rate-limit sign-in, which is why the limits and the 10-character minimum are in place.
- **Deploying early.** I told Claude to deploy so that Claude and ChatGPT could be tested against the live URL. ChatGPT's sign-in has to be tried on the deployed server anyway.
- **Two accounts.** I tested ChatGPT with a different e-mail from Claude, so that "can one user see another user's notes" was tried for real and not only in tests.
- **What I refused.** I pasted a Better Auth dashboard key twice and asked Claude to connect the dashboard. Claude declined, because that needs an extra package the bootcamp does not use. I will delete both keys in the Better Auth dashboard, because they were shown in chat.

## How the server knows who is calling

1. Claude or ChatGPT calls `/mcp` without a token and gets `401` with a pointer to `/.well-known/oauth-protected-resource`.
2. That document names our auth server (`/api/auth`). The client sends the user to our `/login` page with a PKCE challenge (S256 only).
3. After sign-in and **Allow** on `/consent`, the client exchanges the code for a signed access token. It contains `sub` (the user), `azp` (the app), `aud` (our `/mcp`) and `org_id` (the company the user connected with).
4. On each call `requireMcpAuth` verifies that token, then `resolveCaller` checks the user is still a member of that company and reads their current role from D1.
5. Tools receive only this `Caller`. The KV key is built from it, so a tool cannot reach another person's notes even if the model asks for one.

## Security review

What I checked, and what the tests prove (each item has a test in `test/`):

- **Token validation:** missing, garbage, forged-signature, wrong-audience, wrong-issuer, expired and no-`azp` tokens are all refused with `401`. The JWKS endpoint publishes only public keys.
- **OAuth flow:** the full journey (authorize, login, consent, code, token with PKCE) is tested end to end. A second use of a code, a start without PKCE and an unregistered redirect URI are refused.
- **Grant types:** only `authorization_code` and `refresh_token`. The `client_credentials` grant was switched off in the code, and `/api/auth/token` is disabled.
- **Client metadata fetcher (our own):** https only, port 443, no credentials in the URL, no IP addresses, no `localhost` or internal-looking names, and it refuses redirects 301, 302, 303, 307 and 308 but lets 304 through. There is a test for every status.
- **Passwords and abuse:** hashed passwords, minimum length 10, rate limit of 5 sign-in and 5 sign-up attempts per minute (stored in D1), origin and CSRF checks on.
- **Pages:** `/login` and `/consent` send a nonce-based Content-Security-Policy, `frame-ancestors 'none'`, `no-store` and `no-referrer`, and every value shown is HTML-escaped.
- **Secrets:** `BETTER_AUTH_SECRET` is a random value in a git-ignored `.dev.vars`, uploaded with `--secrets-file`. Only `.dev.vars.example` is committed.
- **Mutation checks:** I broke the code on purpose five times (key without the user, admin check removed, membership check removed, 304 counted as a redirect, 307 forgotten). Each time the tests failed, and then I restored the code.

Known limits (not fixed in this step):

- Sign-up is open and e-mail is not verified. Someone can register with another person's e-mail address, but they only get their own empty company and can never see that person's notes.
- I removed the step-03 "notes changed" notification. It was sent by one global handler, so it could tell a listener in company A that something happened in company B.
- Enterprise single sign-on (instruction 9, optional) was not built.

## How I tested

- **Local:** 118 tests in the Workers runtime (`npm test`), including the cross-user and cross-company tests, the demote, promote and remove tests, and the OAuth journey.
- **Live, no sign-in:** `/mcp` without a token returns `401` with the `WWW-Authenticate` header, a made-up token returns `401`, `GET /mcp` returns `405`, and both discovery documents load.
- **Claude:** I signed up, saved a note, listed notes and asked who is in my company. See `claude.png`.
- **ChatGPT, with a second e-mail:** the list was empty, Sara's note was saved, and a question about Ali's note from my Claude account found nothing. See `chatgpt.png`.
- **Server record:** the KV namespace holds exactly two keys, with different `org:` and `user:` parts, one for each account.
- **Lesson:** an earlier ChatGPT answer about Ali came from another, older "Learn-MCP" connector I had also switched on. I switched it off and asked again. Two connectors with the same name can mislead the model, so I check the server's own records.

## Tenant isolation

Tested in `test/isolation.test.ts` and `test/company.test.ts`: another user in the same company and a user in another company cannot list, read or delete my notes, a cursor cannot cross users, no tool has a company, user or role argument, and extra arguments the model makes up are ignored.

## Practice

Practice: 1 D, 2 A, 3 C, 4 C, 5 C, 6 D, 7 C, 8 D, 9 B, 10 C, 11 A, 12 D, 13 C, 14 B, 15 D

## Reflection

- What I learned: how authentication is added to an MCP server: the server answers 401 with discovery information, the client sends the user to a sign-in page, and a signed token then tells every tool who is calling. I also learned which problems come with it: the company and role must come from the token and the database and never from a tool argument, and a model can show old or wrong data, for example from its own memory, from a connector I had forgotten to switch off, or from a KV read that can lag by up to a minute.
- What was hard, and how I got past it: two connectors had the same name, so ChatGPT answered about Ali from the old server. I did not trust the answer: Claude listed the KV keys, saw that each account had its own `org:` and `user:` prefix, and I asked again with only the step-04 connector on. Setting up sign-in itself (discovery, consent, tokens) was also new to me.
- What I will learn next on my own: how row-level security in Neon keeps companies apart in a real database (step 05 onward), and how to give connectors clear names and check which tool a model really called.
