import { describe, expect, it, vi } from "vite-plus/test";
import { ClientMetadataFetchRefused, REDIRECT_STATUSES, createClientMetadataFetcher } from "../src/cimd-fetch.ts";

// The fetcher is given a pretend fetch, so no test ever touches the network.
function fakeFetch(status: number, headers: Record<string, string> = {}) {
	return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(status === 304 ? null : "{}", { status, headers }));
}

const METADATA_URL = "https://claude.ai/oauth/mcp-oauth-client-metadata";

describe("redirects are refused", () => {
	for (const status of [301, 302, 303, 307, 308]) {
		it(`refuses HTTP ${status}, and never follows it`, async () => {
			const upstream = fakeFetch(status, { Location: "https://169.254.169.254/latest/meta-data/" });
			const fetcher = createClientMetadataFetcher(upstream as unknown as typeof fetch);
			await expect(fetcher(METADATA_URL)).rejects.toBeInstanceOf(ClientMetadataFetchRefused);
			expect(upstream).toHaveBeenCalledTimes(1); // one request, to the address it was given, and no more
			expect(upstream.mock.calls[0]?.[1]?.redirect).toBe("manual");
		});
	}

	it("knows exactly the five redirect statuses, and 304 is not one of them", () => {
		expect([...REDIRECT_STATUSES].sort()).toEqual([301, 302, 303, 307, 308]);
		expect(REDIRECT_STATUSES.has(304)).toBe(false);
	});
});

describe("answers that are not redirects pass through", () => {
	it("lets 304 Not Modified through: it means 'your saved copy is still good'", async () => {
		const upstream = fakeFetch(304, { ETag: '"abc"' });
		const fetcher = createClientMetadataFetcher(upstream as unknown as typeof fetch);
		const response = await fetcher(METADATA_URL, { headers: { "If-None-Match": '"abc"' } });
		expect(response.status).toBe(304);
		expect(response.headers.get("etag")).toBe('"abc"');
	});

	it("lets 200 through untouched, with the headers and signal it was given", async () => {
		const upstream = fakeFetch(200, { "Content-Type": "application/json" });
		const fetcher = createClientMetadataFetcher(upstream as unknown as typeof fetch);
		const controller = new AbortController();
		const response = await fetcher(METADATA_URL, { headers: { Accept: "application/json" }, signal: controller.signal });
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("{}");
		const init = upstream.mock.calls[0]?.[1];
		expect(new Headers(init?.headers).get("accept")).toBe("application/json");
		expect(init?.signal).toBe(controller.signal);
	});

	it("leaves 404 and 500 for Better Auth to judge", async () => {
		for (const status of [404, 500]) {
			const fetcher = createClientMetadataFetcher(fakeFetch(status) as unknown as typeof fetch);
			expect((await fetcher(METADATA_URL)).status).toBe(status);
		}
	});

	it("accepts a Request object as well as a string", async () => {
		const upstream = fakeFetch(200);
		const fetcher = createClientMetadataFetcher(upstream as unknown as typeof fetch);
		await fetcher(new Request(METADATA_URL));
		expect(String(upstream.mock.calls[0]?.[0])).toBe(METADATA_URL);
	});
});

describe("addresses that must never be fetched", () => {
	const refused = [
		["plain http", "http://claude.ai/client.json"],
		["an IPv4 number", "https://127.0.0.1/client.json"],
		["the cloud metadata number", "https://169.254.169.254/latest/meta-data/"],
		["a private IPv4 number", "https://10.0.0.5/client.json"],
		["an IPv6 number", "https://[::1]/client.json"],
		["localhost", "https://localhost/client.json"],
		["a .localhost name", "https://app.localhost/client.json"],
		["a .local name", "https://printer.local/client.json"],
		["an .internal name", "https://metadata.google.internal/computeMetadata/v1/"],
		["a one-word name", "https://intranet/client.json"],
		["a user name and password", "https://user:secret@claude.ai/client.json"],
		["an unusual port", "https://claude.ai:8443/client.json"],
		["a file address", "file:///etc/passwd"],
		["something that is not an address", "not a url"],
	] as const;

	for (const [label, url] of refused) {
		it(`refuses ${label}, and does not even try`, async () => {
			const upstream = fakeFetch(200);
			const fetcher = createClientMetadataFetcher(upstream as unknown as typeof fetch);
			await expect(fetcher(url)).rejects.toBeInstanceOf(ClientMetadataFetchRefused);
			expect(upstream).not.toHaveBeenCalled();
		});
	}

	it("accepts the two real client addresses", async () => {
		for (const url of [METADATA_URL, "https://chatgpt.com/oauth/client.json"]) {
			const upstream = fakeFetch(200);
			await createClientMetadataFetcher(upstream as unknown as typeof fetch)(url);
			expect(upstream).toHaveBeenCalledTimes(1);
		}
	});
});
