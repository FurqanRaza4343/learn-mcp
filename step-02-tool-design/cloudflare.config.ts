import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-02",
		// Today's date in UTC. A date ahead of UTC (easy to set from a local clock) is rejected.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-28",
		entrypoint,
		env: {
			// The notes live in this Workers KV namespace (learn-mcp-step-02-notes), not in the Worker's memory,
			// so every copy of the Worker sees the same notes. The id only names the namespace; it is not a secret.
			NOTES: bindings.kv({ id: "491796de8f404e6cb7a5ddaae8e4a3e6" }),
		},
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
