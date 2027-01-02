-- compare_designs reads the flat table too, so it needs an owner like every other business table.
ALTER TABLE staging.flat_sales ADD COLUMN org_id text NOT NULL DEFAULT 'demo';
ALTER TABLE staging.flat_sales DROP CONSTRAINT flat_sales_pkey;
ALTER TABLE staging.flat_sales ADD PRIMARY KEY (org_id, row_no);
