-- Which isolation tier a company is on, and which database binding serves it. It lives in the
-- SHARED database. A company with no row is on the shared tier. Only the operator writes it
-- (scripts/set-tier.ts, as the owner): the Worker may read its own company's row and nothing else.
CREATE TABLE tenants (
	org_id text PRIMARY KEY,
	tier text NOT NULL CHECK (tier IN ('shared', 'enterprise')),
	database_binding text NOT NULL,
	CHECK (
		(tier = 'shared' AND database_binding = 'HYPERDRIVE')
		OR (tier = 'enterprise' AND database_binding = 'HYPERDRIVE_ENTERPRISE')
	)
);

-- Each company's own settings, kept in that company's database.
CREATE TABLE company_settings (
	org_id text PRIMARY KEY,
	currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
	fiscal_year_start_month int NOT NULL CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
	sales_threshold numeric(12, 2) NOT NULL CHECK (sales_threshold >= 0),
	updated_by text NOT NULL,
	updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
	business_table text;
BEGIN
	FOREACH business_table IN ARRAY ARRAY['public.tenants', 'public.company_settings']
	LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
		EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
		EXECUTE format(
			'CREATE POLICY company_isolation ON %s
				USING (org_id = current_setting(''app.tenant_id'', true))
				WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', business_table);
	END LOOP;
END $$;

GRANT SELECT ON tenants TO stockroom_app;
GRANT SELECT, INSERT, UPDATE ON company_settings TO stockroom_app;
