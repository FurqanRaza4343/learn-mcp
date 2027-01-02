import { env } from "cloudflare:workers";
import { Client } from "pg";

// One short-lived connection per use. A Worker must not share a socket between requests,
// and from step 6 Hyperdrive does the pooling.
export async function withClient<T>(run: (client: Client) => Promise<T>): Promise<T> {
	const client = new Client({ connectionString: env.DATABASE_URL });
	// Without a listener, a dropped connection becomes an unhandled error and crashes the request.
	client.on("error", (error) => console.error("Postgres connection error:", error.message));
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}
