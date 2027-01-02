// Direct connections for the tests to the run's own Neon branch.
import { env } from "cloudflare:workers";
import { Client } from "pg";

// The owner bypasses row-level security on Neon, so it sees what the policies would hide.
export function withOwner<T>(run: (client: Client) => Promise<T>): Promise<T> {
	return connectAsOwner((env as unknown as { OWNER_URL: string }).OWNER_URL, run);
}

export function withEnterpriseOwner<T>(run: (client: Client) => Promise<T>): Promise<T> {
	return connectAsOwner((env as unknown as { ENTERPRISE_OWNER_URL: string }).ENTERPRISE_OWNER_URL, run);
}

async function connectAsOwner<T>(connectionString: string, run: (client: Client) => Promise<T>): Promise<T> {
	const client = new Client({ connectionString });
	// Closing a socket in the Workers runtime can report an error after the query has finished.
	client.on("error", () => {});
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

// The role the Worker uses, with or without a company set.
export async function withConnector<T>(
	orgId: string | null,
	run: (client: Client) => Promise<T>,
	connectionString = env.HYPERDRIVE.connectionString,
): Promise<T> {
	const client = new Client({ connectionString });
	// Closing a socket in the Workers runtime can report an error after the query has finished.
	client.on("error", () => {});
	await client.connect();
	try {
		await client.query("BEGIN");
		if (orgId !== null) await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
		return await run(client);
	} finally {
		await client.query("ROLLBACK");
		await client.end();
	}
}
