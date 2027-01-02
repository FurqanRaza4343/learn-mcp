# Tenancy decision record (step 07)

## The question

Stockroom serves many small distributors and one large retailer that wants its own database and
sign-in. How is each company's data kept apart?

## The three isolation models

| | Shared tables + row-level security | Schema per company | Database (or Neon project) per company |
|---|---|---|---|
| Isolation | The database filters rows by policy. One wrong policy affects everyone | Separate tables; a wrong `search_path` or grant crosses over | Strongest: another company's rows are not in the database at all |
| Cost | Lowest | Low | Grows with each company |
| Migrations | Run once | Run once per schema | Run once per database, and they can drift |
| Noisy neighbours | All share compute | All share compute | A database on the same branch still shares compute; a separate project does not |
| Backups and restore | One company cannot be restored alone without extra work | Somewhat easier | Per database or project, depending on the setup |
| Compliance | Hard to promise "your data is separate" | Logical separation | Easiest to show |

## Decision

- **Shared tier (most companies):** shared tables, `org_id` on every row, row-level security enabled
  and forced, and the company set for one transaction from the verified token. The `org_id` column
  alone does not isolate anything: a query that forgets its `WHERE` would return every company's
  rows. The policy is what stops it.
- **Enterprise tier (the large retailer):** its own database, `stockroom_enterprise`, reached through
  its own Hyperdrive config, with the same numbered migrations. Row-level security stays on there too.

**What this costs and does not give.** The dedicated database is on the same Neon branch and compute
as the shared one, so it separates data but not load or restore. A customer who needs that gets a
separate Neon project: only the Hyperdrive config changes, not the tools. Every migration now runs on
two databases (`npm run db:migrate` runs both).

## Where company data is touched, and how each place gets the tenant

| Place | How |
|---|---|
| Every request | `resolveTenant` (`src/router.ts`): user and company from the token, role from D1, tier from `tenants` |
| Read and write tools on sales data | `forTenant(tenant, ...)`, which picks the database and sets the company |
| `list_company_members`, `list_my_companies` | D1, filtered by the token's company or user |
| `invite_member`, `remove_member` | Better Auth's adapter, filtered by the token's company; admin only |
| Company settings | `company_settings` (row-level security) and KV under `org:<orgId>:settings` |
| Company picker and invitation pages | Only the signed-in person's own companies and invitations |
| Resources and prompts | The server has none |
| Logs | Only error names and codes, no rows and no company data |

The `tenants` table lives in the shared database. The Worker's role can read its own company's row
and cannot write it; the operator sets a tier with `npm run db:tier -- <orgId> enterprise`.

## Working in more than one company

A token speaks for one company for its whole life. A person in several companies picks one on
`/select-company` while connecting, and reconnects to use another.

## Known limits

- The server sends no e-mail. An invitation can be accepted only by a signed-in user whose address is
  marked verified, and nothing here verifies an address by itself: the operator does it.
- Per-company single sign-on (instruction 6, optional) is not built.
- Closing a company is not built.
- Changing a company's tier does not move its rows.
- A cached setting can be up to a minute old in another Cloudflare location after an update.

## Test results

`npm test` on 2027-01-02: 117 tests in 13 files. A first run passed 112; one of its failures was a
test pattern that also matched a company A customer ("Quetta Bazaar"), and the rest of that log was
cut off. After fixing the pattern, a second full run passed 115. The two that failed were a test
time limit and an out-of-date list of tool names; after fixing the tests, those two files passed
when run again. A third full run then passed 116 of 117: one paging test got no result for one
call. Its file passed all 6 tests when run again alone. The cause was not found; a dropped
connection to the distant database is a guess.

`test/tenancy/` acts as a shared-tier company and an enterprise company with its own database:
reads on both sides, a write that lands only in the dedicated database, another company's customer
and cursor, a query with no `WHERE`, a token for a company the user is not in, arguments naming
another company, removal and demotion with the same token, admin tools called by a member, KV keys,
the invitation and the company picker. Every attempt to cross failed. The server has no resources or
prompts, and a test checks that.

## Checked on the deployed server (2027-01-02)

Two test companies: A on the shared tier, B on the enterprise tier with its own database.

| Check | Client | Result |
|---|---|---|
| A lists its orders | ChatGPT | Its own customers (`chatgpt.png`) |
| B lists its orders | Claude | Only `Retail ...` customers, which exist only in the dedicated database (`claude.png`) |
| A orders for B's customer | ChatGPT | Refused by the server (`chatgpt-2.png`) |
| B orders for A's customer | Claude | Refused by the server; no order in B's database was made through the server (`claude-2.png`) |
| A user in two companies connects again | Claude | The company picker appeared and did not loop; the connection then spoke for the company chosen |
| The same user, a member in that company, changes its settings | Claude | 403 refused, nothing changed (`claude-3.png`) |

Not checked on the deployed server: the same user picking their own company again after this.
