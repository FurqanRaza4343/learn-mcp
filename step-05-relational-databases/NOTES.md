Live server: https://learn-mcp-step-05.learn-mcp-with-furqan.workers.dev/mcp

# Step 05: from one spreadsheet to 3NF

The starting point is `staging.flat_sales`: 296 rows, 161 orders, one row per order line.

## Problems of the flat table
- Update: changing Karachi Foods' city on one row leaves the customer with two cities.
- Insert: a product with no sale yet cannot be added, because there is no order.
- Delete: deleting Hunza Organics' only order also deletes the customer and the product Apricot Oil.

## 1NF: one value in each cell (`002_first_normal_form.sql`)
Broken by `product_name`, `category`, `unit_price` and `quantity`, where 3 rows hold lists.
Each list item becomes its own row, and `(order_id, line_no)` is the key: 301 lines.

## 2NF: every column depends on the whole key (`003_second_normal_form.sql`)
`order_date`, `customer_name`, `customer_email` and `customer_city` depend on `order_id` alone,
so they move to an orders table. The rest stays on the order lines.

## 3NF: no column depends on another non-key column (`004_third_normal_form.sql`)
- Name and city depend on the customer's e-mail, so they move to `customers`.
- Category depends on the product, so it moves to `products` and `categories`.

## A copy on purpose
`order_items.unit_price` is the price on the day of the sale. `products.list_price` can change
later without changing old orders.

## Companies
Every table has `org_id`, inside every primary and foreign key, so a row of one company cannot
point at a row of another. Row-level security comes in step 6.

## ER diagram
```mermaid
erDiagram
    customers ||--o{ orders : places
    orders ||--|{ order_items : has
    products ||--o{ order_items : "is sold in"
    categories ||--o{ products : groups
    customers {
        text org_id PK
        int customer_id PK
        text name
        text email
        text city
    }
    categories {
        text org_id PK
        int category_id PK
        text name
    }
    products {
        text org_id PK
        int product_id PK
        int category_id FK
        text name
        numeric list_price
    }
    orders {
        text org_id PK
        int order_id PK
        int customer_id FK
        date order_date
    }
    order_items {
        text org_id PK
        int order_id PK
        int line_no PK
        int product_id FK
        int quantity
        numeric unit_price
    }
```

## Practice questions
Practice: 1 B, 2 B, 3 B, 4 D, 5 C, 6 C, 7 A, 8 A, 9 A, 10 D, 11 B, 12 C, 13 C, 14 B, 15 D

## Reflection
- What I learned: after about 3 hours of study, how SQL files are made, what 1NF, 2NF and 3NF are and how they work, what database normalization is, and that a database is designed around the requirements.
- What was hard, and how I got past it: there is more than one database, and understanding which one is used where; I worked on it by studying.
- What I will learn next on my own: this topic in more depth, trying Firebase as well, and looking at document databases.
