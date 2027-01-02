-- The role the Worker connects as. It can read and write business rows, but it cannot change the
-- schema, TRUNCATE, or skip row-level security. It gets LOGIN and a password from
-- scripts/connector.ts, so no password is ever written in a migration.
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_app') THEN
		CREATE ROLE stockroom_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
	END IF;
END $$;

GRANT USAGE ON SCHEMA public, staging TO stockroom_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON customers, categories, products, orders, order_items TO stockroom_app;
GRANT SELECT ON staging.flat_sales TO stockroom_app;
