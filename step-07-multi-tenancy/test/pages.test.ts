import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { consentPage, escapeHtml } from "../src/pages.ts";

const get = (path: string) => exports.default.fetch(`http://localhost${path}`, { headers: { Host: "localhost" } });

describe("the sign-in page", () => {
	it("loads and offers an e-mail and password form, with a way to create an account", async () => {
		const response = await get("/login");
		expect(response.status).toBe(200);
		const html = await response.text();
		expect(html).toContain('type="email"');
		expect(html).toContain('type="password"');
		expect(html).toContain("Create an account");
		expect(html).toContain("salted hash");
	});

	it("cannot be put in a frame, and only runs its own script", async () => {
		const response = await get("/login?client_id=x");
		const csp = response.headers.get("content-security-policy") ?? "";
		expect(csp).toContain("frame-ancestors 'none'");
		expect(csp).toContain("default-src 'none'");
		const nonce = /script-src 'nonce-([^']+)'/.exec(csp)?.[1];
		expect(nonce).toBeTruthy();
		const html = await response.text();
		expect(html).toContain(`<script nonce="${nonce}">`);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	it("uses a new nonce for every response", async () => {
		const nonceOf = async () => /nonce-([^']+)/.exec((await get("/login")).headers.get("content-security-policy") ?? "")?.[1];
		expect(await nonceOf()).not.toBe(await nonceOf());
	});
});

describe("the consent page", () => {
	it("shows the app's name and the company, and the same protections", async () => {
		const response = consentPage({ clientName: "Claude", company: "Karachi Foods", scopes: ["openid", "offline_access"] });
		const html = await response.text();
		expect(html).toContain("Allow <strong>Claude</strong>");
		expect(html).toContain("Karachi Foods");
		expect(html).toContain("openid, offline_access");
		expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
	});

	it("cannot be turned into a script by an app that picks a hostile name", async () => {
		const hostile = `<img src=x onerror="alert(1)"><script>steal()</script>`;
		const html = await consentPage({ clientName: hostile, company: hostile, scopes: [hostile] }).text();
		expect(html).not.toContain("<img src=x");
		expect(html).not.toContain("<script>steal()");
		expect(html).toContain("&lt;img src=x");
	});

	it("escapes the five characters HTML cares about", () => {
		expect(escapeHtml(`<&>"'`)).toBe("&lt;&amp;&gt;&quot;&#39;");
	});
});

describe("other addresses", () => {
	it("answers an unknown path with 404", async () => {
		expect((await get("/nothing-here")).status).toBe(404);
	});

	it("says what the server is at the root, without any data", async () => {
		const response = await get("/");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("MCP server");
	});
});
