import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-03",
		// Today's date in UTC. A date ahead of UTC (easy to set from a local clock) is rejected.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-30",
		entrypoint,
		env: {
			// The notes live in this Workers KV namespace (learn-mcp-step-03-notes), not in the Worker's memory,
			// so every copy of the Worker sees the same notes. This step has its own namespace, never step 02's.
			// The id below is not a secret: it only says which namespace to bind.
			NOTES: bindings.kv({ id: "2329dc2daaeb4c63b89b2f41f8cb034a" }),
		},
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
