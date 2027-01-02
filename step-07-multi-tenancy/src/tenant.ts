// The tenant context: who a request is for. It is resolved once per request (see src/router.ts)
// and handed to every handler. It is never built from anything a client types.
import type { Caller } from "./identity.ts";

export type Tier = "shared" | "enterprise";
export type DatabaseBinding = "HYPERDRIVE" | "HYPERDRIVE_ENTERPRISE";

export type TenantContext = Caller & {
	tier: Tier;
	// Only the router and the data layer read this. Tools never do.
	binding: DatabaseBinding;
};

// A part with a ":" could be read as another company's key, so it is refused.
function safe(part: string): string {
	if (part === "" || part.includes(":")) throw new Error("A tenant key part must be non-empty and hold no ':'.");
	return part;
}

// Every KV key starts with the company, so two companies can never share an entry.
export function tenantKey(tenant: Pick<TenantContext, "orgId">, ...parts: string[]): string {
	return ["org", safe(tenant.orgId), ...parts.map(safe)].join(":");
}

// The name of a Durable Object for one user of one company (used from step 11).
export function tenantObjectName(tenant: Pick<TenantContext, "orgId" | "userId">): string {
	return ["org", safe(tenant.orgId), "user", safe(tenant.userId)].join(":");
}

// What every queue message, Workflow run, task and event carries (used from step 12). The handler
// must re-check the membership and role before acting: this says who asked, not what is still allowed.
export type TenantEnvelope = { orgId: string; userId: string; requestId: string };

export function tenantEnvelope(tenant: Pick<TenantContext, "orgId" | "userId">, requestId: string): TenantEnvelope {
	return { orgId: tenant.orgId, userId: tenant.userId, requestId };
}
