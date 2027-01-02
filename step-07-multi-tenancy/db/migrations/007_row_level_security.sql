-- The half-way tables of the normalization hold customer details and have no company. Nothing
-- reads them any more, so they go.
DROP TABLE staging.order_lines_2nf, staging.orders_2nf, staging.sales_1nf;

-- Who created an order through the server. Empty for the sample data.
ALTER TABLE orders ADD COLUMN created_by text;

-- A second guard behind the WHERE clauses: the database itself shows and accepts only the rows of
-- the company set for the transaction. With no company set the comparison is with NULL, so nothing
-- is visible (it fails closed). FORCE makes the table owner obey too.
DO $$
DECLARE
	business_table text;
BEGIN
	FOREACH business_table IN ARRAY ARRAY['public.customers', 'public.categories', 'public.products',
		'public.orders', 'public.order_items', 'staging.flat_sales']
	LOOP
		EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
		EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
		EXECUTE format(
			'CREATE POLICY company_isolation ON %s
				USING (org_id = current_setting(''app.tenant_id'', true))
				WITH CHECK (org_id = current_setting(''app.tenant_id'', true))', business_table);
	END LOOP;
END $$;
