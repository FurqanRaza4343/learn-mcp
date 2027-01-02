// The tenant router: the one place that knows there is more than one database.
import { env } from "cloudflare:workers";
import type { Client } from "pg";
import { inTenantTransaction } from "./db.ts";
import { resolveCaller, type TokenClaims } from "./identity.ts";
import type { DatabaseBinding, TenantContext, Tier } from "./tenant.ts";

// A fixed list. A value from the database can pick one of these and nothing else.
function connectionString(binding: DatabaseBinding): string {
	switch (binding) {
		case "HYPERDRIVE":
			return env.HYPERDRIVE.connectionString;
		case "HYPERDRIVE_ENTERPRISE":
			return env.HYPERDRIVE_ENTERPRISE.connectionString;
		default:
			// Fail closed: never fall back to the shared database for an unknown name.
			throw new Error("This company's database is not configured.");
	}
}

// Every business query goes through here. The tool hands over the tenant and does not know
// which database it gets.
export function forTenant<T>(tenant: TenantContext, run: (client: Client) => Promise<T>): Promise<T> {
	return inTenantTransaction(connectionString(tenant.binding), tenant.orgId, run);
}

// The list of tiers lives in the shared database. No row means the shared tier. If the lookup
// fails, the request fails: guessing could send a dedicated company to the shared database.
async function lookupTier(orgId: string): Promise<{ tier: Tier; binding: DatabaseBinding }> {
	return inTenantTransaction(env.HYPERDRIVE.connectionString, orgId, async (client) => {
		const result = await client.query<{ tier: Tier; binding: DatabaseBinding }>(
			"SELECT tier, database_binding AS binding FROM tenants WHERE org_id = $1",
			[orgId],
		);
		return result.rows[0] ?? { tier: "shared", binding: "HYPERDRIVE" };
	});
}

export type TenantResult = { ok: true; tenant: TenantContext } | { ok: false; status: number; message: string };

// Once per request: the user and company from the verified token, the role from the membership
// table, and the tier from the tenants table.
export async function resolveTenant(claims: TokenClaims): Promise<TenantResult> {
	const resolved = await resolveCaller(env.DB, claims);
	if (!resolved.ok) return { ok: false, status: 403, message: resolved.message };
	try {
		return { ok: true, tenant: { ...resolved.caller, ...(await lookupTier(resolved.caller.orgId)) } };
	} catch (error) {
		console.error("Tenant lookup failed:", (error as { code?: string }).code ?? (error as Error).name);
		return { ok: false, status: 503, message: "Your company's data is not reachable right now. Try again shortly." };
	}
}
