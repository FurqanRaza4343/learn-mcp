-- 2NF: every column depends on the WHOLE key (order_id, line_no). The date and the customer
-- depend on order_id alone, so they move to a table of orders.
CREATE TABLE staging.orders_2nf (
	order_id       integer PRIMARY KEY,
	order_date     date    NOT NULL,
	customer_name  text    NOT NULL,
	customer_email text    NOT NULL,
	customer_city  text    NOT NULL
);

-- If one order had two different customers or dates, the primary key would stop the migration.
INSERT INTO staging.orders_2nf
SELECT DISTINCT order_id, order_date, customer_name, customer_email, customer_city FROM staging.sales_1nf;

CREATE TABLE staging.order_lines_2nf (
	order_id     integer NOT NULL REFERENCES staging.orders_2nf,
	line_no      integer NOT NULL,
	product_name text    NOT NULL,
	category     text    NOT NULL,
	unit_price   numeric(12, 2) NOT NULL,
	quantity     integer NOT NULL,
	PRIMARY KEY (order_id, line_no)
);

INSERT INTO staging.order_lines_2nf
SELECT order_id, line_no, product_name, category, unit_price, quantity FROM staging.sales_1nf;
