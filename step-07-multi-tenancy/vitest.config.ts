import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			miniflare: {
				// The Worker needs one secret. Tests never use the real one: this is a made-up value that
				// only exists while the tests run, so it cannot open a real session on the live server.
				bindings: {
					BETTER_AUTH_SECRET: "test-only-value-not-a-secret-0123456789abcdef",
					// Only the tests get the owner connection of the run's own branch.
					OWNER_URL: process.env["TEST_OWNER_URL"] ?? "postgresql://none:none@127.0.0.1:1/none",
					ENTERPRISE_OWNER_URL: process.env["TEST_ENTERPRISE_OWNER_URL"] ?? "postgresql://none:none@127.0.0.1:1/none",
				},
			},
		}),
	],
	test: {
		// The first request starts the Worker (a few seconds on a slow
		// machine), which can pass the default 5 second limit.
		testTimeout: 120_000,
		// The files share one database and some write to it, so they take turns.
		fileParallelism: false,
	},
});
