import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [cloudflareTest({ config: true })],
	test: {
		// The first request starts the Worker (a few seconds on a slow
		// machine), which can pass the default 5 second limit.
		testTimeout: 30_000,
	},
});
