// Applies the same numbered migrations to every tenant database.
//   npm run db:migrate      (reads .env.owner)
import { execFileSync } from "node:child_process";

const DATABASES = ["DATABASE_URL", "ENTERPRISE_DATABASE_URL"];
const missing = DATABASES.filter((name) => !process.env[name]);
// Stop before touching anything, so the databases never end up on different versions by mistake.
if (missing.length > 0) throw new Error(`Set ${missing.join(" and ")} in .env.owner.`);

for (const name of DATABASES) {
	console.log(`--- ${name}`);
	execFileSync(process.execPath, ["scripts/migrate.ts"], {
		stdio: "inherit",
		env: { ...process.env, DATABASE_URL: process.env[name] },
	});
}
