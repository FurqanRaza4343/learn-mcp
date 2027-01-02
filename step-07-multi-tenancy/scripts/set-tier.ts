// Puts a company on a tier. Run by the operator, as the owner of the SHARED database:
//   npm run db:tier -- <company id> enterprise|shared
// Move the company's rows to the new database before you switch its tier.
import { Client } from "pg";

const [, , orgId, tier] = process.argv;
if (!orgId || (tier !== "shared" && tier !== "enterprise")) throw new Error("Usage: set-tier.ts <orgId> enterprise|shared");

const client = new Client({ connectionString: process.env["DATABASE_URL"] });
await client.connect();
try {
	await client.query(
		`INSERT INTO tenants (org_id, tier, database_binding) VALUES ($1, $2, $3)
		ON CONFLICT (org_id) DO UPDATE SET tier = $2, database_binding = $3`,
		[orgId, tier, tier === "enterprise" ? "HYPERDRIVE_ENTERPRISE" : "HYPERDRIVE"],
	);
	console.log(`Company ${orgId} is on the ${tier} tier.`);
} finally {
	await client.end();
}
