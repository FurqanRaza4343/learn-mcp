// Act as one company and try to reach another. Company A is on the shared tier, company E on the
// enterprise tier with its own database. Every attempt must fail.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ALICE, BOB, ERIN, callTool, mcpRequest, rawMcpRequest, seedDatabase, tokenFor } from "../helpers.ts";
import { withConnector, withEnterpriseOwner, withOwner } from "../owner.ts";

beforeEach(async () => {
	await seedDatabase();
	await env.SETTINGS_CACHE.delete("org:org_a:settings");
	await env.SETTINGS_CACHE.delete("org:org_e:settings");
	await withOwner((c) => c.query("DELETE FROM company_settings"));
	await withEnterpriseOwner((c) => c.query("DELETE FROM company_settings"));
});

const ONLY_A = /Madina|Karachi|Basmati|Grocery|Hunza/;
const ONLY_E = /Enterprise Only Customer|Quetta Goods|Quetta Carpet/;
const DECOY = /Stale Shared Copy/;

let counter = 0;
const next = () => ++counter;
const text = (r: Awaited<ReturnType<typeof callTool>>) => JSON.stringify(r.body.result);

const READS: Array<[string, Record<string, unknown>]> = [
	["list_orders", {}],
	["get_sales_summary", { group_by: "customer" }],
	["answer_business_question", { question: "inactive_customers" }],
	["answer_business_question", { question: "recent_orders" }],
	["compare_designs", { question: "customer_cities" }],
];

describe("shared and dedicated tenants", () => {
	it("each reads only its own database, on every read tool", async () => {
		for (const [tool, args] of READS) {
			const asE = await callTool(next(), tool, args, ERIN);
			expect(asE.body.result?.isError, tool).toBeUndefined();
			expect(text(asE), `${tool} as E`).not.toMatch(ONLY_A);
			expect(text(asE), `${tool} as E`).not.toMatch(DECOY);
			const asA = await callTool(next(), tool, args, ALICE);
			expect(text(asA), `${tool} as A`).not.toMatch(ONLY_E);
		}
		expect(text(await callTool(next(), "list_orders", {}, ERIN))).toMatch(/Enterprise Only Customer/);
	});

	it("writes a dedicated company's order to its own database only", async () => {
		const made = await callTool(next(), "create_order", { customer: "Enterprise Only Customer", items: [{ product: "Quetta Carpet", quantity: 1 }] }, ERIN);
		expect(made.body.result?.isError).toBeUndefined();
		const count = "SELECT count(*)::int AS n FROM orders WHERE org_id = 'org_e'";
		expect((await withEnterpriseOwner((c) => c.query(count))).rows[0]?.n).toBe(2);
		expect((await withOwner((c) => c.query(count))).rows[0]?.n).toBe(0);
	});

	it("cannot order for another company's customer or page with its cursor", async () => {
		const order = await callTool(next(), "create_order", { customer: "Enterprise Only Customer", items: [{ product: "Quetta Carpet", quantity: 1 }] }, ALICE);
		expect(order.body.result?.isError).toBe(true);
		const cursor = btoa("2099-01-01|999999").replaceAll("=", "");
		expect(text(await callTool(next(), "list_orders", { cursor }, ERIN))).not.toMatch(ONLY_A);
	});

	it("is still blocked when a query forgets its WHERE clause", async () => {
		const all = "SELECT * FROM customers";
		const asA = await withConnector("org_a", (c) => c.query(all));
		expect(JSON.stringify(asA.rows)).not.toMatch(ONLY_E);
		expect(JSON.stringify(asA.rows)).not.toMatch(DECOY);
		const inDedicated = await withConnector("org_a", (c) => c.query(all), env.HYPERDRIVE_ENTERPRISE.connectionString);
		expect(inDedicated.rows).toEqual([]);
		const nobody = await withConnector(null, (c) => c.query(all), env.HYPERDRIVE_ENTERPRISE.connectionString);
		expect(nobody.rows).toEqual([]);
	});

	it("does not let the Worker's role put a company on another tier", async () => {
		await expect(
			withConnector("org_a", (c) => c.query("INSERT INTO tenants VALUES ('org_a', 'enterprise', 'HYPERDRIVE_ENTERPRISE')")),
		).rejects.toThrow(/permission denied/);
		expect((await withConnector("org_a", (c) => c.query("SELECT * FROM tenants"))).rows).toEqual([]);
	});
});

describe("the company comes from the token and nowhere else", () => {
	it("no tool takes a company or user id", async () => {
		const { body } = await mcpRequest(next(), "tools/list");
		const names = (body.result?.tools ?? []).flatMap((t) => Object.keys(t.inputSchema?.properties ?? {}));
		expect(names.filter((n) => /^(org|company|user|tenant)_?(id)?$/i.test(n))).toEqual([]);
	});

	it("ignores an argument that names another company", async () => {
		const result = await callTool(next(), "list_orders", { org_id: "org_e" }, ALICE);
		expect(text(result)).not.toMatch(ONLY_E);
	});

	it("refuses a token for a company the user does not belong to", async () => {
		const token = await tokenFor(ALICE, { orgId: "org_e" });
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(403);
	});

	it("has no resources or prompts to cross through", async () => {
		for (const method of ["resources/list", "prompts/list"]) {
			const { body } = await mcpRequest(next(), method);
			expect(body.result?.resources ?? body.result?.prompts ?? []).toEqual([]);
		}
	});
});

describe("removal, demotion and roles", () => {
	it("stops a removed member on their next call", async () => {
		const token = await tokenFor(BOB);
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(200);
		const removed = await callTool(next(), "remove_member", { email: BOB.email }, ALICE);
		expect(removed.body.result?.isError).toBeUndefined();
		expect((await rawMcpRequest(next(), "tools/list", {}, token)).status).toBe(403);
	});

	it("stops a demoted admin from calling an admin tool with the same token", async () => {
		const token = await tokenFor(ALICE);
		await env.DB.prepare('UPDATE "member" SET "role" = \'member\' WHERE "userId" = ?1').bind(ALICE.userId).run();
		const result = await callTool(next(), "update_company_settings", { currency: "USD" }, token);
		expect(text(result)).toContain("403");
	});

	it("refuses every admin tool to a member", async () => {
		const calls: Array<[string, Record<string, unknown>]> = [
			["update_company_settings", { currency: "USD" }],
			["invite_member", { email: "x@x.example" }],
			["remove_member", { email: ALICE.email }],
		];
		for (const [tool, args] of calls) expect(text(await callTool(next(), tool, args, BOB)), tool).toContain("403");
	});

	it("lets an admin touch only their own company's members", async () => {
		const result = await callTool(next(), "remove_member", { email: ERIN.email }, ALICE);
		expect(text(result)).toContain("not a member of your company");
		expect((await rawMcpRequest(next(), "tools/list", {}, ERIN)).status).toBe(200);
	});

	it("lists only the caller's own companies", async () => {
		const result = await callTool(next(), "list_my_companies", {}, ALICE);
		expect(text(result)).toContain("Karachi Foods");
		expect(text(result)).not.toContain("Enterprise Retail");
	});
});

describe("settings and their cache", () => {
	it("keeps each company's settings apart, in KV and in the database", async () => {
		await callTool(next(), "get_company_settings", {}, ERIN);
		await callTool(next(), "update_company_settings", { currency: "USD" }, ALICE);
		expect(text(await callTool(next(), "get_company_settings", {}, ALICE))).toContain("USD");
		expect(text(await callTool(next(), "get_company_settings", {}, ERIN))).not.toContain("USD");
		const keys = (await env.SETTINGS_CACHE.list()).keys.map((k) => k.name).sort();
		expect(keys).toEqual(["org:org_a:settings", "org:org_e:settings"]);
		expect((await withEnterpriseOwner((c) => c.query("SELECT org_id FROM company_settings"))).rows).toEqual([]);
	});

	it("keeps the other values when only one changes", async () => {
		await callTool(next(), "update_company_settings", { sales_threshold: 5000 }, ERIN);
		const result = await callTool(next(), "update_company_settings", { currency: "AED" }, ERIN);
		expect(result.body.result?.structuredContent).toEqual({ currency: "AED", fiscal_year_start_month: 7, sales_threshold: 5000 });
	});
});
