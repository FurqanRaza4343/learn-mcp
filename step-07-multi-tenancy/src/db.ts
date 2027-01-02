import { Client } from "pg";

// One transaction for one company. The company is sent as a parameter and lasts only for this
// transaction, so a pooled connection never carries it over to the next request. Row-level
// security reads it. Only src/router.ts calls this: it chooses the database.
export async function inTenantTransaction<T>(
	connectionString: string,
	orgId: string,
	run: (client: Client) => Promise<T>,
): Promise<T> {
	// Hyperdrive pools the real connections; this client is cheap and lives for one request.
	const client = new Client({ connectionString });
	// Without a listener, a dropped connection becomes an unhandled error and crashes the request.
	client.on("error", (error) => console.error("Postgres connection error:", error.name));
	await client.connect();
	try {
		await client.query("BEGIN");
		try {
			await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
			const result = await run(client);
			await client.query("COMMIT");
			return result;
		} catch (error) {
			await client.query("ROLLBACK");
			throw error;
		}
	} finally {
		await client.end();
	}
}
