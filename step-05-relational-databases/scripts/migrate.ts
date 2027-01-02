// Applies the numbered SQL files in db/migrations/ in order, each one once.
// Run with: npm run db:migrate   (a DATABASE_URL set in the shell wins over the one in .dev.vars)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const dir = process.argv[2] ?? "db/migrations";
const url = process.env["DATABASE_URL"];
if (!url) throw new Error("DATABASE_URL is not set. Put it in .dev.vars.");

// Names start with a fixed-width number (001_, 002_), so sorting by name is the order to run them.
const files = readdirSync(dir)
	.filter((name) => name.endsWith(".sql"))
	.sort();
const badName = files.find((name) => !/^\d{3}_\w+\.sql$/.test(name));
if (badName) throw new Error(`Migration names look like 001_create_tables.sql, not ${badName}.`);

const client = new Client({ connectionString: url });
client.on("error", (error) => console.error("Postgres connection error:", error.message));
await client.connect();
try {
	// Two runs at the same time would both apply the same file. The lock makes the second one wait.
	await client.query("SELECT pg_advisory_lock(727001)");
	await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
		name text PRIMARY KEY,
		applied_at timestamptz NOT NULL DEFAULT now()
	)`);
	const done = await client.query<{ name: string }>("SELECT name FROM public.schema_migrations");
	const applied = new Set(done.rows.map((row) => row.name));

	for (const name of files) {
		if (applied.has(name)) continue;
		// The change and its record are saved together, or not at all.
		await client.query("BEGIN");
		try {
			await client.query(readFileSync(join(dir, name), "utf8"));
			await client.query("INSERT INTO public.schema_migrations (name) VALUES ($1)", [name]);
			await client.query("COMMIT");
		} catch (error) {
			await client.query("ROLLBACK");
			throw new Error(`Migration ${name} failed and was rolled back.`, { cause: error });
		}
		console.log(`applied ${name}`);
	}
	console.log("Database is up to date.");
} finally {
	await client.end();
}
