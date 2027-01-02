import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import { existsSync, readFileSync } from "node:fs";

// From `cf hyperdrive create` (node scripts/hyperdrive.ts). Not a secret.
const HYPERDRIVE_ID = "739cf3c5294049b794af66cd686dcd1e";
// The dedicated database of the enterprise tier has its own config (hyperdrive-enterprise.json).
const HYPERDRIVE_ENTERPRISE_ID = "0042ac527d444c12b932c5b8c0188b7e";

// Local runs reach the dev branch directly, with the string kept in the git-ignored .dev.vars.
// Tests set the variable to their own branch. The fallback reaches nothing.
function localDatabaseUrl(name: string): string {
	const fromFile = existsSync(".dev.vars")
		? new RegExp(`^${name}=(.+)$`, "m").exec(readFileSync(".dev.vars", "utf8"))?.[1]?.trim()
		: undefined;
	return process.env[name] ?? fromFile ?? "postgresql://none:none@127.0.0.1:5432/none";
}

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-07",
		// The newest date the pinned local runtime (workerd) supports; it rejects anything later.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-31",
		entrypoint,
		env: {
			// Better Auth keeps users, sessions, companies and registered clients in this D1 database
			// (learn-mcp-step-07-auth), and only auth data goes there. The id is not a secret.
			DB: bindings.d1({ id: "88f76d18-0244-478b-bf2b-046a74ca72c5" }),
			// The public address of this Worker, used to build sign-in links and to name the token's audience.
			// It is not a secret. For local work, .dev.vars can set it to http://localhost:8787.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-07.learn-mcp-with-furqan.workers.dev"),
			// A secret. The config only says that the Worker needs it; the value is uploaded with the deploy
			// (from the git-ignored .dev.vars) or set with `cf workers secrets update`, never in a file we commit.
			BETTER_AUTH_SECRET: bindings.secret(),
			// Neon, through Hyperdrive, which pools connections and holds the connector role's password.
			// Caching is off on that config (see hyperdrive.json): a cached result does not know which
			// company asked. The id is not a secret.
			HYPERDRIVE: bindings.hyperdrive({
				id: HYPERDRIVE_ID,
				dev: { connectionString: localDatabaseUrl("HYPERDRIVE_LOCAL_URL") },
			}),
			HYPERDRIVE_ENTERPRISE: bindings.hyperdrive({
				id: HYPERDRIVE_ENTERPRISE_ID,
				dev: { connectionString: localDatabaseUrl("HYPERDRIVE_ENTERPRISE_LOCAL_URL") },
			}),
			// Per-company settings cache. Every key starts with the company (see src/tenant.ts).
			SETTINGS_CACHE: bindings.kv({ id: "05a4dd5589944683b90a2b04c3b88f0d" }),
		},
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
