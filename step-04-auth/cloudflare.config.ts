import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-04",
		// Today's date in UTC. A date ahead of UTC (easy to set from a local clock) is rejected.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-31",
		entrypoint,
		env: {
			// The notes live in this Workers KV namespace (learn-mcp-step-04-notes), not in the Worker's memory,
			// so every copy of the Worker sees the same notes. This step has its own namespace, never step 03's.
			// The id below is not a secret: it only says which namespace to bind.
			NOTES: bindings.kv({ id: "59ad75818066478e8d01eff18aaf8b99" }),
			// Better Auth keeps users, sessions, companies and registered clients in this D1 database
			// (learn-mcp-step-04-auth), and only auth data goes there. The id is not a secret.
			DB: bindings.d1({ id: "c6def258-8b38-4519-850d-7d8163fd9cb0" }),
			// The public address of this Worker, used to build sign-in links and to name the token's audience.
			// It is not a secret. For local work, .dev.vars can set it to http://localhost:8787.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-04.learn-mcp-with-furqan.workers.dev"),
			// A secret. The config only says that the Worker needs it; the value is uploaded with the deploy
			// (from the git-ignored .dev.vars) or set with `cf workers secrets update`, never in a file we commit.
			BETTER_AUTH_SECRET: bindings.secret(),
		},
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
