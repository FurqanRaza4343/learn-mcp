// The sales data behind the three read-only tools. All SQL here is fixed and written by us.
// The model only picks a name from a list, and the only value sent to the database is the
// company, as a parameter ($1), taken from the verified token.
import type { Client } from "pg";
import { z } from "zod";

const cell = z.union([z.string(), z.number(), z.null()]);
const table = z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), cell)) });
export type Table = z.infer<typeof table>;

async function run(client: Client, sql: string, orgId: string): Promise<Table> {
	const result = await client.query<Record<string, string | number | null>>(sql, [orgId]);
	return { columns: result.fields.map((field) => field.name), rows: result.rows };
}

// Order lines of one company, with their order. Every join includes org_id.
const LINES = `FROM order_items AS i
	JOIN orders AS o ON o.org_id = i.org_id AND o.order_id = i.order_id`;
const PRODUCTS = `JOIN products AS p ON p.org_id = i.org_id AND p.product_id = i.product_id`;
const CUSTOMERS = `JOIN customers AS c ON c.org_id = o.org_id AND c.customer_id = o.customer_id`;
const REVENUE = "sum(i.quantity * i.unit_price)::float8 AS revenue";

const QUESTIONS = {
	monthly_revenue: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, ${REVENUE}
		${LINES} WHERE i.org_id = $1 GROUP BY 1 ORDER BY 1`,
	top_products: `SELECT p.name AS product, sum(i.quantity)::int AS units, ${REVENUE}
		${LINES} ${PRODUCTS} WHERE i.org_id = $1 GROUP BY p.name ORDER BY revenue DESC, product LIMIT 5`,
	best_customers: `SELECT c.name AS customer, c.city, count(DISTINCT o.order_id)::int AS orders, ${REVENUE}
		${LINES} ${CUSTOMERS} WHERE i.org_id = $1 GROUP BY c.customer_id, c.name, c.city ORDER BY revenue DESC, customer LIMIT 5`,
	revenue_by_category: `SELECT g.name AS category, ${REVENUE}
		${LINES} ${PRODUCTS} JOIN categories AS g ON g.org_id = p.org_id AND g.category_id = p.category_id
		WHERE i.org_id = $1 GROUP BY g.name ORDER BY revenue DESC`,
	revenue_by_city: `SELECT c.city, ${REVENUE}
		${LINES} ${CUSTOMERS} WHERE i.org_id = $1 GROUP BY c.city ORDER BY revenue DESC`,
	average_order_value: `SELECT count(*)::int AS orders, round(avg(total), 2)::float8 AS average_order_value
		FROM (SELECT sum(i.quantity * i.unit_price) AS total FROM order_items AS i WHERE i.org_id = $1 GROUP BY i.order_id) AS t
		HAVING count(*) > 0`,
	orders_per_month: `SELECT to_char(o.order_date, 'YYYY-MM') AS month, count(*)::int AS orders
		FROM orders AS o WHERE o.org_id = $1 GROUP BY 1 ORDER BY 1`,
	units_sold_by_product: `SELECT p.name AS product, sum(i.quantity)::int AS units
		FROM order_items AS i ${PRODUCTS} WHERE i.org_id = $1 GROUP BY p.name ORDER BY units DESC, product`,
	recent_orders: `SELECT o.order_id, o.order_date::text AS order_date, c.name AS customer, sum(i.quantity * i.unit_price)::float8 AS total
		${LINES} ${CUSTOMERS} WHERE i.org_id = $1 GROUP BY o.order_id, o.order_date, c.name ORDER BY o.order_date DESC, o.order_id DESC LIMIT 10`,
	// "Quiet" is measured from the newest order in the data, not from today's clock.
	inactive_customers: `SELECT c.name AS customer, c.city, max(o.order_date)::text AS last_order
		FROM customers AS c LEFT JOIN orders AS o ON o.org_id = c.org_id AND o.customer_id = c.customer_id
		WHERE c.org_id = $1 GROUP BY c.customer_id, c.name, c.city
		HAVING max(o.order_date) IS NULL OR max(o.order_date) < (SELECT max(order_date) - 60 FROM orders WHERE org_id = $1)
		ORDER BY last_order NULLS FIRST`,
};

const questionNames = Object.keys(QUESTIONS) as [keyof typeof QUESTIONS, ...Array<keyof typeof QUESTIONS>];

export const answerInput = z.object({
	question: z.enum(questionNames).describe(
		"monthly_revenue, top_products (5 by revenue), best_customers (5 by revenue), revenue_by_category, revenue_by_city, average_order_value, orders_per_month, units_sold_by_product, recent_orders (last 10), inactive_customers (no order in the last 60 days of the data).",
	),
});
export const answerOutput = z.object({ question: z.string(), ...table.shape });

export async function answerQuestion(client: Client, orgId: string, question: keyof typeof QUESTIONS) {
	return { question, ...(await run(client, QUESTIONS[question], orgId)) };
}

// ---- the schema ------------------------------------------------------------------------------
const TABLE_NAMES = ["customers", "categories", "products", "orders", "order_items"];

export const describeInput = z.object({});
export const describeOutput = z.object({
	tables: z.array(
		z.object({
			name: z.string(),
			columns: z.array(z.object({ name: z.string(), type: z.string(), nullable: z.boolean() })),
			keys: z.array(z.string()),
		}),
	),
});

// The shape of the tables is the same for every company, so this reads no company's rows.
export async function describeSchema(client: Client): Promise<z.infer<typeof describeOutput>> {
	const columns = await client.query<{ table_name: string; name: string; type: string; nullable: boolean }>(
		`SELECT table_name, column_name AS name, data_type AS type, is_nullable = 'YES' AS nullable
		 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1)
		 ORDER BY table_name, ordinal_position`,
		[TABLE_NAMES],
	);
	const keys = await client.query<{ table_name: string; definition: string }>(
		`SELECT r.relname AS table_name, pg_get_constraintdef(k.oid) AS definition
		 FROM pg_constraint AS k JOIN pg_class AS r ON r.oid = k.conrelid
		 WHERE k.connamespace = 'public'::regnamespace AND k.contype IN ('p', 'f', 'u') AND r.relname = ANY($1)
		 ORDER BY r.relname, k.contype DESC, definition`,
		[TABLE_NAMES],
	);
	return {
		tables: TABLE_NAMES.map((name) => ({
			name,
			columns: columns.rows
				.filter((column) => column.table_name === name)
				.map((column) => ({ name: column.name, type: column.type, nullable: column.nullable })),
			keys: keys.rows.filter((key) => key.table_name === name).map((key) => key.definition),
		})),
	};
}

// ---- the flat design against the normalized one ----------------------------------------------
// A cell that holds a list ('20, 2') is not a number, so plain SQL on the flat table must skip it.
const NUMERIC_CELLS = "unit_price ~ '^[0-9.]+$' AND quantity ~ '^[0-9]+$'";

const COMPARISONS = {
	total_revenue: {
		flat: `SELECT coalesce(sum(unit_price::numeric * quantity::int), 0)::float8 AS revenue, count(*)::int AS rows_counted
			FROM staging.flat_sales WHERE org_id = $1 AND ${NUMERIC_CELLS}`,
		normalized: `SELECT coalesce(sum(i.quantity * i.unit_price), 0)::float8 AS revenue, count(*)::int AS rows_counted
			FROM order_items AS i WHERE i.org_id = $1`,
	},
	top_products: {
		flat: `SELECT product_name AS product, sum(quantity::int)::int AS units
			FROM staging.flat_sales WHERE org_id = $1 AND quantity ~ '^[0-9]+$' GROUP BY 1 ORDER BY units DESC, product LIMIT 5`,
		normalized: `SELECT p.name AS product, sum(i.quantity)::int AS units
			FROM order_items AS i ${PRODUCTS} WHERE i.org_id = $1 GROUP BY p.name ORDER BY units DESC, product LIMIT 5`,
	},
	customer_cities: {
		flat: `SELECT customer_name AS customer, count(DISTINCT customer_city)::int AS different_cities, count(*)::int AS times_written
			FROM staging.flat_sales WHERE org_id = $1 GROUP BY 1 ORDER BY 1`,
		normalized: `SELECT name AS customer, city, 1 AS times_written FROM customers WHERE org_id = $1 ORDER BY 1`,
	},
};

export const compareInput = z.object({
	question: z
		.enum(["total_revenue", "top_products", "customer_cities"])
		.describe("Which question to run against both the old spreadsheet table and the normalized tables."),
});
export const compareOutput = z.object({
	question: z.string(),
	flat: table,
	normalized: table,
	anomalies: z.array(z.string()),
});

export async function compareDesigns(client: Client, orgId: string, question: keyof typeof COMPARISONS) {
	const flat = await run(client, COMPARISONS[question].flat, orgId);
	const normalized = await run(client, COMPARISONS[question].normalized, orgId);
	const facts = await client.query<{ rows: number; packed: number; customers: number; moved: number }>(
		`SELECT count(*)::int AS rows,
			count(*) FILTER (WHERE NOT (${NUMERIC_CELLS}))::int AS packed,
			count(DISTINCT customer_email)::int AS customers,
			(SELECT count(*)::int FROM (SELECT 1 FROM staging.flat_sales WHERE org_id = $1
				GROUP BY customer_email HAVING count(DISTINCT customer_city) > 1) AS m) AS moved
		 FROM staging.flat_sales WHERE org_id = $1`,
		[orgId],
	);
	const { rows = 0, packed = 0, customers = 0, moved = 0 } = facts.rows[0] ?? {};
	const anomalies =
		rows === 0
			? []
			: [
					`${packed} row(s) of the spreadsheet hold several products in one cell (breaks 1NF), so plain SQL cannot add them up.`,
					`Customer details are written ${rows} times for ${customers} customers, so changing a city means changing many rows (update anomaly).`,
					`${moved} customer(s) have more than one city in the spreadsheet.`,
					"A new product cannot be recorded before its first sale, and deleting a customer's only order deletes the customer (insert and delete anomalies).",
				];
	return { question, flat, normalized, anomalies };
}
