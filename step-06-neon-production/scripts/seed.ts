// Copies the sample sales of the 'demo' company into another company.
// Run with: npm run db:seed -- <your company id>
import { Client } from "pg";

// Parents first, so every foreign key finds its row.
const TABLES: Array<[table: string, columns: string]> = [
	["customers", "customer_id, name, email, city"],
	["categories", "category_id, name"],
	["products", "product_id, category_id, name, list_price"],
	["orders", "order_id, customer_id, order_date"],
	["order_items", "order_id, line_no, product_id, quantity, unit_price"],
	[
		"staging.flat_sales",
		"row_no, order_id, order_date, customer_name, customer_email, customer_city, product_name, category, unit_price, quantity",
	],
];

export async function seedCompany(client: Client, orgId: string): Promise<void> {
	await client.query("BEGIN");
	try {
		// The table and column names come from the fixed list above. Only the company is a value.
		for (const [table, columns] of TABLES) {
			await client.query("SELECT set_config('app.tenant_id', 'demo', true)");
			await client.query(`CREATE TEMP TABLE sample ON COMMIT DROP AS SELECT ${columns} FROM ${table} WHERE org_id = 'demo'`);
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
			await client.query(
				`INSERT INTO ${table} (org_id, ${columns}) SELECT $1, ${columns} FROM sample ON CONFLICT DO NOTHING`,
				[orgId],
			);
			await client.query("DROP TABLE sample");
		}
		await client.query("COMMIT");
	} catch (error) {
		await client.query("ROLLBACK");
		throw error;
	}
}

if (process.argv[1]?.endsWith("seed.ts")) {
	const orgId = process.argv[2];
	if (!orgId) throw new Error("Give the company id: npm run db:seed -- <orgId>");
	const client = new Client({ connectionString: process.env["DATABASE_URL"] });
	await client.connect();
	try {
		await seedCompany(client, orgId);
		console.log(`Sample sales copied to company ${orgId}.`);
	} finally {
		await client.end();
	}
}
