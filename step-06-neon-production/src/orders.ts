// Paging through orders, totals, and the one tool that writes.
import type { Client } from "pg";
import { z } from "zod";

// A mistake the model can fix. Its message is shown to the model; other errors are not.
export class ToolError extends Error {}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date as YYYY-MM-DD.");
const range = {
	from: day.optional().describe("First order date to include, YYYY-MM-DD."),
	to: day.optional().describe("Last order date to include, YYYY-MM-DD."),
};

export const listOrdersInput = z.object({
	...range,
	customer: z.string().trim().min(1).max(100).optional().describe("Part of a customer's name."),
	product: z.string().trim().min(1).max(100).optional().describe("Part of a product's name: only orders that contain it."),
	limit: z.number().int().min(1).max(50).default(20).describe("Orders per page."),
	cursor: z.string().max(100).optional().describe("nextCursor from the previous page, with the same filters."),
});
const orderRow = z.object({
	order_id: z.number(),
	order_date: z.string(),
	customer: z.string(),
	lines: z.number(),
	total: z.number(),
});
export const listOrdersOutput = z.object({ orders: z.array(orderRow), nextCursor: z.string().optional() });

function readCursor(cursor: string): [string, number] {
	const match = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/.exec(Buffer.from(cursor, "base64url").toString());
	if (!match) throw new ToolError("That cursor is not valid. Call list_orders again without a cursor.");
	return [match[1] as string, Number(match[2])];
}

export async function listOrders(client: Client, orgId: string, input: z.infer<typeof listOrdersInput>) {
	const [afterDate, afterId] = input.cursor ? readCursor(input.cursor) : [null, null];
	const result = await client.query<z.infer<typeof orderRow>>(
		`SELECT o.order_id, o.order_date::text AS order_date, c.name AS customer,
			count(*)::int AS lines, sum(i.quantity * i.unit_price)::float8 AS total
		FROM orders AS o
		JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
		JOIN order_items AS i ON i.org_id = o.org_id AND i.order_id = o.order_id
		WHERE o.org_id = $1
			AND ($2::date IS NULL OR o.order_date >= $2)
			AND ($3::date IS NULL OR o.order_date <= $3)
			AND ($4::text IS NULL OR c.name ILIKE '%' || $4 || '%')
			AND ($5::text IS NULL OR EXISTS (
				SELECT 1 FROM order_items AS x
				JOIN products AS p ON p.org_id = x.org_id AND p.product_id = x.product_id
				WHERE x.org_id = o.org_id AND x.order_id = o.order_id AND p.name ILIKE '%' || $5 || '%'))
			AND ($6::date IS NULL OR (o.order_date, o.order_id) < ($6::date, $7::int))
		GROUP BY o.order_id, o.order_date, c.name
		ORDER BY o.order_date DESC, o.order_id DESC
		LIMIT $8`,
		[orgId, input.from ?? null, input.to ?? null, input.customer ?? null, input.product ?? null, afterDate, afterId, input.limit + 1],
	);
	// One row more than asked for tells us whether another page exists.
	const orders = result.rows.slice(0, input.limit);
	const last = orders.at(-1);
	const more = result.rows.length > input.limit && last;
	return {
		orders,
		...(more ? { nextCursor: Buffer.from(`${last.order_date}|${last.order_id}`).toString("base64url") } : {}),
	};
}

export const summaryInput = z.object({
	group_by: z.enum(["month", "product", "customer"]).describe("What each total is for."),
	...range,
});
export const summaryOutput = z.object({
	group_by: z.string(),
	rows: z.array(z.object({ name: z.string(), orders: z.number(), revenue: z.number() })),
});

const GROUPS = {
	month: { name: "to_char(o.order_date, 'YYYY-MM')", order: "name" },
	product: { name: "p.name", order: "revenue DESC, name" },
	customer: { name: "c.name", order: "revenue DESC, name" },
};

export async function salesSummary(client: Client, orgId: string, input: z.infer<typeof summaryInput>) {
	// Both pieces come from the fixed list above, never from the caller's text.
	const group = GROUPS[input.group_by];
	const result = await client.query<{ name: string; orders: number; revenue: number }>(
		`SELECT ${group.name} AS name, count(DISTINCT o.order_id)::int AS orders, sum(i.quantity * i.unit_price)::float8 AS revenue
		FROM order_items AS i
		JOIN orders AS o ON o.org_id = i.org_id AND o.order_id = i.order_id
		JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id
		JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
		WHERE i.org_id = $1
			AND ($2::date IS NULL OR o.order_date >= $2)
			AND ($3::date IS NULL OR o.order_date <= $3)
		GROUP BY 1 ORDER BY ${group.order} LIMIT 50`,
		[orgId, input.from ?? null, input.to ?? null],
	);
	return { group_by: input.group_by, rows: result.rows };
}

export const createOrderInput = z.object({
	customer: z.string().trim().min(1).max(100).describe("The customer's exact name."),
	items: z
		.array(
			z.object({
				product: z.string().trim().min(1).max(100).describe("The product's exact name."),
				quantity: z.number().int().min(1).max(1000),
			}),
		)
		.min(1)
		.max(20),
});
export const createOrderOutput = z.object({
	order_id: z.number(),
	order_date: z.string(),
	customer: z.string(),
	lines: z.array(z.object({ product: z.string(), quantity: z.number(), unit_price: z.number() })),
	total: z.number(),
});

// Runs inside forTenant's transaction: if anything below throws, nothing at all is saved.
export async function createOrder(client: Client, orgId: string, userId: string, input: z.infer<typeof createOrderInput>) {
	// One order number at a time per company; the lock ends with the transaction.
	await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [orgId]);

	const customers = await client.query<{ customer_id: number; name: string }>(
		"SELECT customer_id, name FROM customers WHERE org_id = $1 AND lower(name) = lower($2)",
		[orgId, input.customer],
	);
	const customer = customers.rows[0];
	if (!customer || customers.rows.length > 1) {
		throw new ToolError(
			`No single customer is called "${input.customer}". Call get_sales_summary with group_by "customer" to see the names. Nothing was saved.`,
		);
	}
	const next = await client.query<{ id: number }>(
		"SELECT coalesce(max(order_id), 1000) + 1 AS id FROM orders WHERE org_id = $1",
		[orgId],
	);
	const orderId = next.rows[0]?.id ?? 1001;
	const inserted = await client.query<{ order_date: string }>(
		`INSERT INTO orders (org_id, order_id, customer_id, order_date, created_by)
		VALUES ($1, $2, $3, current_date, $4) RETURNING order_date::text`,
		[orgId, orderId, customer.customer_id, userId],
	);

	const lines: Array<{ product: string; quantity: number; unit_price: number }> = [];
	for (const [index, item] of input.items.entries()) {
		// The price is copied from the catalog, never taken from the caller.
		const line = await client.query<{ unit_price: number }>(
			`INSERT INTO order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
			SELECT $1, $2, $3, product_id, $4, list_price FROM products WHERE org_id = $1 AND lower(name) = lower($5)
			RETURNING unit_price::float8`,
			[orgId, orderId, index + 1, item.quantity, item.product],
		);
		const price = line.rows[0]?.unit_price;
		if (price === undefined) {
			throw new ToolError(
				`There is no product called "${item.product}". Call get_sales_summary with group_by "product" to see the names. Nothing was saved.`,
			);
		}
		lines.push({ product: item.product, quantity: item.quantity, unit_price: price });
	}
	return {
		order_id: orderId,
		order_date: inserted.rows[0]?.order_date ?? "",
		customer: customer.name,
		lines,
		total: lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0),
	};
}
