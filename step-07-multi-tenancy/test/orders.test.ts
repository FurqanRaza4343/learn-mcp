import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { ALICE, CAROL, callTool, seedDatabase } from "./helpers.ts";
import { withOwner } from "./owner.ts";

beforeEach(seedDatabase);

// Other test files count company B's one order, so remove what these tests create.
const removeNewOrders = () =>
	withOwner(async (client) => {
		await client.query("DELETE FROM order_items WHERE org_id = 'org_b' AND order_id > 1");
		await client.query("DELETE FROM orders WHERE org_id = 'org_b' AND order_id > 1");
	});
afterAll(removeNewOrders);

let counter = 0;
const next = () => ++counter;
type Page = { orders: Array<{ order_id: number; customer: string }>; nextCursor?: string };

const ordersOfB = () =>
	withOwner(async (client) => (await client.query<{ n: number }>("SELECT count(*)::int AS n FROM orders WHERE org_id = 'org_b'")).rows[0]?.n);

describe("list_orders", () => {
	it("pages through every order exactly once", async () => {
		const seen: number[] = [];
		let cursor: string | undefined;
		do {
			const { body } = await callTool(next(), "list_orders", { limit: 50, ...(cursor ? { cursor } : {}) }, ALICE);
			const page = body.result?.structuredContent as Page;
			seen.push(...page.orders.map((order) => order.order_id));
			cursor = page.nextCursor;
		} while (cursor);
		expect(seen).toHaveLength(161);
		expect(new Set(seen).size).toBe(161);
	});

	it("filters by customer and date, and refuses a made-up cursor", async () => {
		const { body } = await callTool(next(), "list_orders", { customer: "madina", from: "2026-01-01", to: "2026-03-31" }, ALICE);
		const page = body.result?.structuredContent as Page;
		expect(page.orders.length).toBeGreaterThan(0);
		for (const order of page.orders) expect(order.customer).toBe("Madina Wholesale");
		const bad = await callTool(next(), "list_orders", { cursor: "nonsense" }, ALICE);
		expect(bad.body.result?.isError).toBe(true);
	});
});

describe("get_sales_summary", () => {
	it("totals the year by month, product and customer to the same figure", async () => {
		for (const group_by of ["month", "product", "customer"]) {
			const { body } = await callTool(next(), "get_sales_summary", { group_by }, ALICE);
			const { rows } = body.result?.structuredContent as { rows: Array<{ revenue: number }> };
			expect(rows.reduce((sum, row) => sum + row.revenue, 0), group_by).toBe(4051720);
		}
	});
});

describe("create_order", () => {
	beforeEach(removeNewOrders);
	const create = (args: Record<string, unknown>) => callTool(next(), "create_order", args, CAROL);
	const lamp = { customer: "Only Lahore Customer", items: [{ product: "Lahore Lamp", quantity: 3 }] };

	it("saves the order with the catalog price", async () => {
		const { body } = await create(lamp);
		expect(body.result?.structuredContent).toMatchObject({ order_id: 2, total: 1500 });
		expect(await ordersOfB()).toBe(2);
	});

	it("saves nothing at all when the second line is wrong", async () => {
		const { body } = await create({
			...lamp,
			items: [{ product: "Lahore Lamp", quantity: 1 }, { product: "No Such Thing", quantity: 1 }],
		});
		expect(body.result?.isError).toBe(true);
		expect(body.result?.content?.[0]?.text).toContain("Nothing was saved");
		expect(await ordersOfB()).toBe(1);
	});

	it("cannot order for another company's customer, and says the same as for a missing one", async () => {
		const other = await create({ ...lamp, customer: "Madina Wholesale" });
		const missing = await create({ ...lamp, customer: "Nobody At All" });
		const text = (reply: typeof other, name: string) => reply.body.result?.content?.[0]?.text?.replace(name, "X");
		expect(text(other, "Madina Wholesale")).toBe(text(missing, "Nobody At All"));
		expect(await ordersOfB()).toBe(1);
	});
});
