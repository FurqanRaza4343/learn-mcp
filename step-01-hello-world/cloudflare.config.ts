import { defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

// One Worker per bootcamp step, so every earlier step stays live while it is graded.
export default defineConfig({
	worker: {
		name: "learn-mcp-step-01",
		// Today's date in UTC. A date ahead of UTC (easy to set from a local clock) is rejected.
		// No Node.js compatibility flag is set: that support is on by default for dates from 2026-08-04.
		compatibilityDate: "2026-12-26",
		entrypoint,
		// No `observability` block yet: logs and traces can cost money, and step 17 adds them on purpose.
	},
});
