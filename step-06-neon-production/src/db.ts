import { env } from "cloudflare:workers";
import { Client } from "pg";

// Every business query goes through here. The company comes from the verified token, is sent as a
// parameter and lasts only for this transaction, so a pooled connection never carries it over to
// the next request. Row-level security reads it.
export async function forTenant<T>(orgId: string, run: (client: Client) => Promise<T>): Promise<T> {
	// Hyperdrive pools the real connections; this client is cheap and lives for one request.
	const client = new Client({ connectionString: env.HYPERDRIVE.connectionString });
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
