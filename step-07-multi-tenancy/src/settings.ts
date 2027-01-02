// Each company's own settings: stored in its database under row-level security, cached in KV.
import { z } from "zod";
import { forTenant } from "./router.ts";
import { tenantKey, type TenantContext } from "./tenant.ts";

const settings = z.object({
	currency: z.string(),
	fiscal_year_start_month: z.number(),
	sales_threshold: z.number(),
});
export type Settings = z.infer<typeof settings>;

const DEFAULTS: Settings = { currency: "PKR", fiscal_year_start_month: 7, sales_threshold: 0 };
const COLUMNS = "currency, fiscal_year_start_month, sales_threshold::float8 AS sales_threshold";

export const getSettingsInput = z.object({});
export const settingsOutput = settings;
export const updateSettingsInput = z.object({
	currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter code such as PKR or USD.").optional(),
	fiscal_year_start_month: z.number().int().min(1).max(12).optional().describe("1 is January, 7 is July."),
	sales_threshold: z.number().min(0).max(1_000_000_000).multipleOf(0.01).optional(),
});

export async function readSettings(cache: KVNamespace, tenant: TenantContext): Promise<Settings> {
	const key = tenantKey(tenant, "settings");
	const cached = settings.safeParse(await cache.get(key, "json"));
	if (cached.success) return cached.data;
	const stored = await forTenant(tenant, async (client) => {
		const result = await client.query<Settings>(`SELECT ${COLUMNS} FROM company_settings WHERE org_id = $1`, [tenant.orgId]);
		return result.rows[0] ?? DEFAULTS;
	});
	// Five minutes, so that even a missed delete does not stay wrong for long.
	await cache.put(key, JSON.stringify(stored), { expirationTtl: 300 });
	return stored;
}

export async function updateSettings(
	cache: KVNamespace,
	tenant: TenantContext,
	change: z.infer<typeof updateSettingsInput>,
): Promise<Settings> {
	const saved = await forTenant(tenant, async (client) => {
		const result = await client.query<Settings>(
			`INSERT INTO company_settings AS s (org_id, currency, fiscal_year_start_month, sales_threshold, updated_by)
			VALUES ($1, coalesce($2, $5), coalesce($3::int, $6), coalesce($4::numeric, $7), $8)
			ON CONFLICT (org_id) DO UPDATE SET
				currency = coalesce($2, s.currency),
				fiscal_year_start_month = coalesce($3::int, s.fiscal_year_start_month),
				sales_threshold = coalesce($4::numeric, s.sales_threshold),
				updated_by = $8, updated_at = now()
			RETURNING ${COLUMNS}`,
			[
				tenant.orgId,
				change.currency ?? null,
				change.fiscal_year_start_month ?? null,
				change.sales_threshold ?? null,
				DEFAULTS.currency,
				DEFAULTS.fiscal_year_start_month,
				DEFAULTS.sales_threshold,
				tenant.userId,
			],
		);
		return result.rows[0] as Settings;
	});
	// After the commit. KV can take up to a minute to forget the old value in other places.
	await cache.delete(tenantKey(tenant, "settings"));
	return saved;
}
