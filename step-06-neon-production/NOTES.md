Live server: https://learn-mcp-step-06.learn-mcp-with-furqan.workers.dev/mcp

# Step 06: production data access

## What changed
- Hyperdrive pools the connections to Neon. Query caching is off, because a cached result does not
  know which company asked.
- Two database roles: the owner runs migrations; `stockroom_app` (the Worker) reads and writes
  business rows but cannot change the schema, TRUNCATE or bypass row-level security.
- Row-level security is enabled and forced on all six business tables, with `USING` and `WITH CHECK`.
- `forTenant` sets the company inside each transaction, from the verified token.
- New tools: `list_orders` (cursor pages), `get_sales_summary`, `create_order` (one transaction).

## Which check catches which bug
Each bug was planted on purpose, `test/rls.test.ts` was run, and the bug was removed.

| Planted bug | Caught by |
|---|---|
| A policy with `WITH CHECK (true)` | data matrix: tables, "refuses to write a row for another company" |
| A query with no company set (outside `forTenant`) | data matrix: tools, "every read tool" (company A gets nothing) |
| A query with no `org_id` in its `WHERE` | query check only. The matrix passes, because row-level security still hides the rows |

On Neon the owner role bypasses row-level security, so the policies protect the Worker's role, and
the query check can use the owner to test the filters on their own.

## Practice questions
Practice: 1 C, 2 C, 3 A, 4 A, 5 C, 6 C, 7 C, 8 D, 9 B, 10 B, 11 A, 12 D, 13 A, 14 B, 15 C

## Reflection
- What I learned: how Neon branches are used to work beside production, how row-level security works, how it is added and how it secures data, and how Hyperdrive is used instead of requests going straight to the database, with connection pooling.
- What was hard, and how I got past it: understanding RLS, and how access for the owner works and applying RLS to the owner too.
- What I will learn next on my own: testing this in my other systems as well.
