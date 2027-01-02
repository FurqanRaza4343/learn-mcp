// Prints the SQL for Better Auth's tables, built from the same configuration the Worker uses.
//
//   node scripts/generate-auth-migration.ts > migrations/0001_better_auth.sql
//
// It runs in Node, not in the Worker, on a throwaway in-memory SQLite database (D1 is SQLite
// underneath), so it touches no real database and needs no secret. Run it again whenever a
// plugin or option that changes the tables changes, then add the result as a NEW numbered file.
import { DatabaseSync } from "node:sqlite";
import { getMigrations } from "better-auth/db/migration";
import { buildAuth } from "../src/auth-core.ts";
import { createClientMetadataFetcher } from "../src/cimd-fetch.ts";

const auth = buildAuth({
	database: new DatabaseSync(":memory:"),
	// Fake values: nothing is signed or stored, only the table shapes matter.
	secret: "schema-generation-only-not-a-real-secret",
	origin: "https://schema.example.com",
	fetchClientMetadataResource: createClientMetadataFetcher(),
});

const { compileMigrations } = await getMigrations(auth.options);
const sql = await compileMigrations();
process.stdout.write(`${sql.trim()}\n`);
