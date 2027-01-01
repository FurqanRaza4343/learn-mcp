import { env } from "cloudflare:workers";
import { buildAuth } from "./auth-core.ts";
import { createClientMetadataFetcher } from "./cimd-fetch.ts";

// The one Better Auth instance of this Worker, built when the Worker starts.
// It holds configuration and a database handle, never anything about a request or a user:
// who is calling is read from the token on every request (see src/identity.ts).
export const auth = buildAuth({
	database: env.DB,
	secret: env.BETTER_AUTH_SECRET,
	origin: env.BETTER_AUTH_URL,
	fetchClientMetadataResource: createClientMetadataFetcher(),
});
