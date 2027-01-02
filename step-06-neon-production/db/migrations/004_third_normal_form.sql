-- 3NF: no column depends on another non-key column. City depends on the customer, not on the order.
-- Category depends on the product, not on the line. Each fact gets the table it describes.
-- Every table carries org_id (the company), and it is part of every key, so a row of one company
-- can never point at a row of another. The sample data goes to the company 'demo'.
CREATE TABLE customers (
	org_id      text    NOT NULL,
	customer_id integer NOT NULL,
	name        text    NOT NULL,
	email       text    NOT NULL,
	city        text    NOT NULL,
	PRIMARY KEY (org_id, customer_id),
	UNIQUE (org_id, email)
);

CREATE TABLE categories (
	org_id      text    NOT NULL,
	category_id integer NOT NULL,
	name        text    NOT NULL,
	PRIMARY KEY (org_id, category_id),
	UNIQUE (org_id, name)
);

CREATE TABLE products (
	org_id      text    NOT NULL,
	product_id  integer NOT NULL,
	category_id integer NOT NULL,
	name        text    NOT NULL,
	list_price  numeric(12, 2) NOT NULL CHECK (list_price >= 0),
	PRIMARY KEY (org_id, product_id),
	UNIQUE (org_id, name),
	FOREIGN KEY (org_id, category_id) REFERENCES categories
);

CREATE TABLE orders (
	org_id      text    NOT NULL,
	order_id    integer NOT NULL,
	customer_id integer NOT NULL,
	order_date  date    NOT NULL,
	PRIMARY KEY (org_id, order_id),
	FOREIGN KEY (org_id, customer_id) REFERENCES customers
);

CREATE TABLE order_items (
	org_id     text    NOT NULL,
	order_id   integer NOT NULL,
	line_no    integer NOT NULL,
	product_id integer NOT NULL,
	quantity   integer NOT NULL CHECK (quantity > 0),
	-- A copy on purpose: the price on the day of the sale. A new list price must not change old orders.
	unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
	PRIMARY KEY (org_id, order_id, line_no),
	FOREIGN KEY (org_id, order_id) REFERENCES orders,
	FOREIGN KEY (org_id, product_id) REFERENCES products
);

INSERT INTO customers
SELECT 'demo', row_number() OVER (ORDER BY customer_email), customer_name, customer_email, customer_city
FROM (SELECT DISTINCT customer_name, customer_email, customer_city FROM staging.orders_2nf) AS c;

INSERT INTO categories
SELECT 'demo', row_number() OVER (ORDER BY category), category
FROM (SELECT DISTINCT category FROM staging.order_lines_2nf) AS c;

-- The list price of a product is the price of its latest sale.
INSERT INTO products
SELECT 'demo', row_number() OVER (ORDER BY p.product_name), c.category_id, p.product_name, p.unit_price
FROM (
	SELECT DISTINCT ON (l.product_name) l.product_name, l.category, l.unit_price
	FROM staging.order_lines_2nf AS l JOIN staging.orders_2nf AS o USING (order_id)
	ORDER BY l.product_name, o.order_date DESC, o.order_id DESC
) AS p
JOIN categories AS c ON c.org_id = 'demo' AND c.name = p.category;

INSERT INTO orders
SELECT 'demo', o.order_id, c.customer_id, o.order_date
FROM staging.orders_2nf AS o JOIN customers AS c ON c.org_id = 'demo' AND c.email = o.customer_email;

INSERT INTO order_items
SELECT 'demo', l.order_id, l.line_no, p.product_id, l.quantity, l.unit_price
FROM staging.order_lines_2nf AS l JOIN products AS p ON p.org_id = 'demo' AND p.name = l.product_name;
