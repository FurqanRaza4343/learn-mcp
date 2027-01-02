import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-05",
		// The newest date the pinned local runtime (workerd) supports; it rejects anything later.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-31",
		entrypoint,
		env: {
			// Better Auth keeps users, sessions, companies and registered clients in this D1 database
			// (learn-mcp-step-05-auth), and only auth data goes there. The id is not a secret.
			DB: bindings.d1({ id: "426bc687-5fc0-4d08-93c3-7f083c299599" }),
			// The public address of this Worker, used to build sign-in links and to name the token's audience.
			// It is not a secret. For local work, .dev.vars can set it to http://localhost:8787.
			BETTER_AUTH_URL: bindings.text("https://learn-mcp-step-05.learn-mcp-with-furqan.workers.dev"),
			// A secret. The config only says that the Worker needs it; the value is uploaded with the deploy
			// (from the git-ignored .dev.vars) or set with `cf workers secrets update`, never in a file we commit.
			BETTER_AUTH_SECRET: bindings.secret(),
			// The Neon connection string. It holds a password, so it is a secret and never in this file.
			DATABASE_URL: bindings.secret(),
		},
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
