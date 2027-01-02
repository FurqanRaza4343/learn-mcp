-- 1NF: one value in each cell. Cells such as 'Sugar 1kg, Notebook A4' become one row each,
-- and the text columns get real number types. (order_id, line_no) identifies one line.
CREATE TABLE staging.sales_1nf (
	order_id       integer NOT NULL,
	line_no        integer NOT NULL,
	order_date     date    NOT NULL,
	customer_name  text    NOT NULL,
	customer_email text    NOT NULL,
	customer_city  text    NOT NULL,
	product_name   text    NOT NULL,
	category       text    NOT NULL,
	unit_price     numeric(12, 2) NOT NULL,
	quantity       integer NOT NULL,
	PRIMARY KEY (order_id, line_no)
);

INSERT INTO staging.sales_1nf
SELECT f.order_id,
	row_number() OVER (PARTITION BY f.order_id ORDER BY f.row_no, part.n),
	f.order_date, f.customer_name, f.customer_email, f.customer_city,
	part.product_name, part.category, part.unit_price::numeric, part.quantity::integer
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
	string_to_array(f.product_name, ', '),
	string_to_array(f.category, ', '),
	string_to_array(f.unit_price, ', '),
	string_to_array(f.quantity, ', ')
) WITH ORDINALITY AS part (product_name, category, unit_price, quantity, n);
