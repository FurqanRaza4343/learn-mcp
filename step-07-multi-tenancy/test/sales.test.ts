import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ALICE, CAROL, callTool, mcpRequest, seedDatabase } from "./helpers.ts";

// These run real SQL on a Neon branch made for the run (see scripts/test.ts).
beforeEach(seedDatabase);

let counter = 0;
const next = () => ++counter;
type Table = { rows: Array<Record<string, string | number | null>> };

const ask = async (question: string, person = ALICE) => {
	const { body } = await callTool(next(), "answer_business_question", { question }, person);
	expect(body.result?.isError).toBeUndefined();
	return (body.result?.structuredContent as Table).rows;
};

const QUESTIONS = [
	"monthly_revenue", "top_products", "best_customers", "revenue_by_category", "revenue_by_city",
	"average_order_value", "orders_per_month", "units_sold_by_product", "recent_orders", "inactive_customers",
];

describe("answer_business_question", () => {
	it("runs all ten named questions", async () => {
		for (const question of QUESTIONS) await ask(question);
	});

	it("adds up the sample year, whichever way it is grouped", async () => {
		const total = async (question: string) => (await ask(question)).reduce((sum, row) => sum + Number(row["revenue"]), 0);
		expect(await total("monthly_revenue")).toBe(4051720);
		expect(await total("revenue_by_category")).toBe(4051720);
		expect(await total("revenue_by_city")).toBe(4051720);
		expect(await ask("monthly_revenue")).toHaveLength(12);
	});

	it("gives another company only its own figures", async () => {
		expect(await ask("best_customers", CAROL)).toEqual([
			{ customer: "Only Lahore Customer", city: "Lahore", orders: 1, revenue: 1000 },
		]);
		expect(JSON.stringify(await ask("recent_orders", ALICE))).not.toContain("Lahore Customer");
	});

	it("refuses a question that is not on the list, so no SQL can be sent in", async () => {
		const { body } = await callTool(next(), "answer_business_question", { question: "SELECT * FROM customers" });
		expect(body.result?.isError ?? body.error !== undefined).toBe(true);
	});
});

describe("describe_schema", () => {
	it("shows the five tables, with the company in every primary key", async () => {
		const { body } = await callTool(next(), "describe_schema", {});
		const { tables } = body.result?.structuredContent as { tables: Array<{ name: string; keys: string[] }> };
		expect(tables.map((t) => t.name)).toEqual(["customers", "categories", "products", "orders", "order_items"]);
		for (const t of tables) expect(t.keys.find((key) => key.startsWith("PRIMARY KEY"))).toContain("org_id");
	});
});

describe("compare_designs", () => {
	const compare = async (question: string, person = ALICE) => {
		const { body } = await callTool(next(), "compare_designs", { question }, person);
		return body.result?.structuredContent as { flat: Table; normalized: Table; anomalies: string[] };
	};

	it("shows that the flat table misses sales that the normalized tables count", async () => {
		const result = await compare("total_revenue");
		expect(result.normalized.rows[0]?.["revenue"]).toBe(4051720);
		expect(Number(result.flat.rows[0]?.["revenue"])).toBeLessThan(4051720);
		expect(result.anomalies[0]).toContain("3 row(s)");
	});

	it("shows nothing of company A to company B, whose spreadsheet is empty", async () => {
		const result = await compare("customer_cities", CAROL);
		expect(result.flat.rows).toEqual([]);
		expect(result.anomalies).toEqual([]);
		expect(result.normalized.rows).toEqual([{ customer: "Only Lahore Customer", city: "Lahore", times_written: 1 }]);
	});
});

describe("the tools", () => {
	it("mark every writing tool as not read-only, and none takes a company or a user as input", async () => {
		const { body } = await mcpRequest(next(), "tools/list");
		const tools = body.result?.tools ?? [];
		expect(tools.map((t) => t.name).sort()).toEqual([
			"answer_business_question", "compare_designs", "create_order", "describe_schema",
			"get_company_settings", "get_sales_summary", "invite_member", "list_company_members",
			"list_my_companies", "list_orders", "remove_member", "update_company_settings",
		]);
		const writing = ["create_order", "invite_member", "remove_member", "update_company_settings"];
		for (const tool of tools) {
			expect(tool.annotations?.["readOnlyHint"], tool.name).toBe(!writing.includes(tool.name));
			expect(tool.annotations?.["destructiveHint"], tool.name).toBe(tool.name === "remove_member");
			for (const name of Object.keys(tool.inputSchema?.properties ?? {})) {
				// The role of the person being invited, not of the caller: only admins reach this tool.
				if (tool.name === "invite_member" && name === "role") continue;
				expect(name).not.toMatch(/^(org_?id|organization|company|tenant|user_?id|user|role)$/i);
			}
		}
	});
});
