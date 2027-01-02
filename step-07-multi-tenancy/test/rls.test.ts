// The data matrix: act as one company against every table and every tool, and find nothing of
// another company's. Plus a check of the queries themselves, which row-level security would hide.
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { listOrders, salesSummary } from "../src/orders.ts";
import { answerInput, answerQuestion, compareDesigns } from "../src/sales.ts";
import { ALICE, CAROL, callTool, seedDatabase } from "./helpers.ts";
import { withConnector, withOwner } from "./owner.ts";

beforeEach(seedDatabase);

const TABLES = ["customers", "categories", "products", "orders", "order_items", "staging.flat_sales"];
// Words that only company A's data holds, and only company B's.
const ONLY_A = /Madina|Karachi|Basmati|Grocery|Hunza/;
const ONLY_B = /Only Lahore Customer|Lahore Lamp|Lahore Goods/;

let counter = 0;
const next = () => ++counter;

describe("the connector role", () => {
	it("cannot skip row-level security, change the schema or truncate", async () => {
		await withOwner(async (client) => {
			const role = await client.query(
				"SELECT rolbypassrls, rolsuper, rolcreatedb, rolcreaterole, pg_has_role(rolname, 'neon_superuser', 'member') AS admin FROM pg_roles WHERE rolname = 'stockroom_app'",
			);
			expect(role.rows).toEqual([{ rolbypassrls: false, rolsuper: false, rolcreatedb: false, rolcreaterole: false, admin: false }]);
			for (const table of TABLES) {
				const flags = await client.query(
					"SELECT relrowsecurity, relforcerowsecurity, has_table_privilege('stockroom_app', oid, 'TRUNCATE') AS truncate FROM pg_class WHERE oid = $1::regclass",
					[table],
				);
				expect(flags.rows, table).toEqual([{ relrowsecurity: true, relforcerowsecurity: true, truncate: false }]);
			}
			const ways = await client.query(
				`SELECT c.relname FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
				 WHERE n.nspname IN ('public', 'staging') AND c.relkind IN ('v', 'm') AND has_table_privilege('stockroom_app', c.oid, 'SELECT')
				 UNION ALL
				 SELECT p.proname FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid = p.pronamespace
				 WHERE n.nspname IN ('public', 'staging') AND p.prosecdef`,
			);
			expect(ways.rows).toEqual([]);
		});
		await expect(withConnector("org_a", (client) => client.query("CREATE TABLE public.mine (x int)"))).rejects.toThrow();
	});
});

describe("data matrix: tables", () => {
	for (const table of TABLES) {
		it(`${table}: a company sees only its own rows, and no company sees none`, async () => {
			const others = await withConnector("org_b", (c) => c.query(`SELECT count(*)::int AS n FROM ${table} WHERE org_id <> 'org_b'`));
			expect(others.rows[0]?.n).toBe(0);
			const none = await withConnector(null, (c) => c.query(`SELECT count(*)::int AS n FROM ${table}`));
			expect(none.rows[0]?.n).toBe(0);
		});
	}

	it("refuses to write a row for another company, or move one there", async () => {
		const insert = "INSERT INTO customers VALUES ('org_a', 999, 'Planted', 'p@x.example', 'Nowhere')";
		await expect(withConnector("org_b", (c) => c.query(insert))).rejects.toThrow(/row-level security/);
		await expect(withConnector("org_b", (c) => c.query("UPDATE customers SET org_id = 'org_a'"))).rejects.toThrow(/row-level security/);
		const deleted = await withConnector("org_b", (c) => c.query("DELETE FROM order_items WHERE org_id = 'org_a'"));
		expect(deleted.rowCount).toBe(0);
	});
});

const CALLS: Array<[tool: string, args: Record<string, unknown>]> = [
	...answerInput.shape.question.options.map((question): [string, Record<string, unknown>] => ["answer_business_question", { question }]),
	...["total_revenue", "top_products", "customer_cities"].map((question): [string, Record<string, unknown>] => ["compare_designs", { question }]),
	...["month", "product", "customer"].map((group_by): [string, Record<string, unknown>] => ["get_sales_summary", { group_by }]),
	["list_orders", {}],
	["list_orders", { customer: "a", product: "a" }],
	["describe_schema", {}],
];

describe("data matrix: tools", () => {
	it("shows neither company anything of the other's, on every read tool", async () => {
		for (const [tool, args] of CALLS) {
			const asB = await callTool(next(), tool, args, CAROL);
			expect(asB.body.result?.isError, tool).toBeUndefined();
			expect(JSON.stringify(asB.body.result), `${tool} as B`).not.toMatch(ONLY_A);
			const asA = await callTool(next(), tool, args, ALICE);
			expect(JSON.stringify(asA.body.result), `${tool} as A`).not.toMatch(ONLY_B);
		}
		// And company A really does get its own data, so an empty answer cannot pass for isolation.
		const mine = await callTool(next(), "list_orders", {}, ALICE);
		expect((mine.body.result?.structuredContent as { orders: unknown[] }).orders).toHaveLength(20);
		// About 35 calls, each opening two database connections to a distant region.
	}, 360_000);
});

// Row-level security hides a forgotten "WHERE org_id". So run every query as the owner, which
// bypasses the policies: only the query's own filter can keep company A out now.
describe("query check: every query filters by company itself", () => {
	it("finds nothing of company A when run for company B without row-level security", async () => {
		await withOwner(async (client) => {
			const results: Array<[string, unknown]> = [];
			for (const q of answerInput.shape.question.options) results.push([q, await answerQuestion(client, "org_b", q)]);
			for (const q of ["total_revenue", "top_products", "customer_cities"] as const) {
				results.push([q, await compareDesigns(client, "org_b", q)]);
			}
			for (const group_by of ["month", "product", "customer"] as const) {
				results.push([group_by, await salesSummary(client, "org_b", { group_by })]);
			}
			results.push(["list_orders", await listOrders(client, "org_b", { limit: 50 })]);
			for (const [name, result] of results) expect(JSON.stringify(result), name).not.toMatch(ONLY_A);
			// A query without a company filter would also count company A's orders and money.
			const total = await salesSummary(client, "org_b", { group_by: "month" });
			expect(total.rows).toEqual([{ name: "2026-06", orders: 1, revenue: 1000 }]);
		});
	});
});
