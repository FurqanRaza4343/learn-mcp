// How the server fetches a client's "metadata document" (CIMD).
//
// When Claude or ChatGPT connects, it says "my client_id is https://claude.ai/..." and that URL
// returns a small JSON file that names the client and lists its allowed redirect addresses.
// Our server has to download that file. The URL is chosen by whoever is calling us, so it is
// untrusted input: this is the classic SSRF risk (a caller who gets the server to fetch an
// address it should never touch). This file is the one place that fetch happens, and it makes
// three promises:
//
//   1. Only a plain https:// address on a public-looking host name (no IP numbers, no
//      localhost, no internal names, no passwords in the URL, no odd ports).
//   2. A redirect is never followed. A redirect could send us from a harmless-looking address
//      to an internal one, so 301, 302, 303, 307 and 308 are refused.
//   3. 304 Not Modified is NOT a redirect. When Better Auth refreshes a cached document it asks
//      "has it changed?" and a 304 answer means "no, keep what you have". Refusing it would
//      break the refresh, so it passes through.

// The only status codes that mean "go to another address". 304 is deliberately not here.
export const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

export class ClientMetadataFetchRefused extends Error {
	constructor(reason: string) {
		super(`Client metadata fetch refused: ${reason}`);
		this.name = "ClientMetadataFetchRefused";
	}
}

// Host names that only make sense inside a private network. A Worker cannot reach most of these
// anyway, but the server must not rely on that: refuse them up front.
const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet"];

function assertPublicHttpsUrl(raw: string): URL {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new ClientMetadataFetchRefused("not a valid URL");
	}
	if (url.protocol !== "https:") throw new ClientMetadataFetchRefused("only https:// addresses are allowed");
	if (url.username || url.password) throw new ClientMetadataFetchRefused("the address must not contain a user name or password");
	if (url.port && url.port !== "443") throw new ClientMetadataFetchRefused("only the standard https port is allowed");

	const host = url.hostname.toLowerCase().replace(/\.+$/, "");
	// An IPv6 literal is written [::1]; an IPv4 literal is four numbers. Either one skips the
	// name checks below, so both are refused outright. (WHATWG URL also turns 0x7f.1 into 127.0.0.1.)
	if (host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
		throw new ClientMetadataFetchRefused("IP addresses are not allowed, use a host name");
	}
	if (!host.includes(".")) throw new ClientMetadataFetchRefused("a single-word host name is not public");
	if (host === "localhost" || INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
		throw new ClientMetadataFetchRefused("internal host names are not allowed");
	}
	return url;
}

// Pass the real fetch in production. A test passes a fake one, so no test touches the network.
export function createClientMetadataFetcher(
	fetchImpl: typeof fetch = fetch,
): (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> {
	return async (input, init) => {
		const raw = input instanceof Request ? input.url : String(input);
		const url = assertPublicHttpsUrl(raw);

		// "manual" means: hand the 3xx answer back to us instead of following it.
		const response = await fetchImpl(url.toString(), { ...init, redirect: "manual" });

		// The Workers runtime gives back the real 3xx answer when redirect is "manual".
		if (REDIRECT_STATUSES.has(response.status)) {
			await response.body?.cancel();
			throw new ClientMetadataFetchRefused(`the address answered with a redirect (HTTP ${response.status})`);
		}
		return response;
	};
}
