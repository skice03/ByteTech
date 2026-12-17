# ByteTech

ByteTech is a computer hardware and software store built with React, Express and MySQL.

- **A1 · Catalog.** Preview categories on the home page or open All products to browse the full catalog. The seed includes 34 products in five categories.
- **A2 · Search.** Search by product name and see when nothing matches.
- **A3 · Cart.** Add, update and remove items. The server checks stock and calculates the total. The cart persists after logout.
- **A4 · Accounts.** Register, log in, log out and manage saved delivery addresses.
- **A5 · Checkout.** Choose an address and delivery method (Standard 12 RON or Express 20 RON), then review the order. The server checks the reviewed cart and total, reserves stock and removes only ordered items. Retrying with the same key returns the saved order. [Checkout details](backend/api.md#checkout-a5)
- **A6 · Sandbox payments.** Pay an existing order in RON using Stripe Checkout. A signed webhook confirms payment. [Stripe setup and test order](backend/api.md#stripe-sandbox)
- **A7 · Stock.** Checkout reserves stock, confirmation deducts it, and cancellation restores a paid order’s stock. [Stock and checkout integration](backend/api.md#stock-management)
- **A8 · Order history.** Customers see their own orders with date, products, quantities, total and status, as they were when ordered. [Order history](backend/api.md#order-history-a8)
- **A9 · Administration.** Administrators manage products, categories, stock and product images, delete products with no order history and empty categories, filter orders by status and move paid orders to Shipped and Delivered or cancel them. [Administration](backend/api.md#administration-a9)
- **A10 · Security.** The server validates input and protects browser writes and admin access. [API and frontend integration](backend/api.md#frontend-handoff)
- **A11 · Responsive design.** Every page, including checkout, order history and the admin screens, fits a 360 px wide phone screen without horizontal scrolling.
- **A12 · Tests.** `npm test` runs the API and MySQL suites. [Test configuration](backend/api.md#verification)

## Optional features

- **B1 · Filters.** Results update automatically as you change the category, RON price range, availability or sort order. Share the results by URL.
- **B3 · Reviews.** After delivery, buyers and admins can rate their own purchases from 1 to 5 stars, leave a comment and delete their own reviews. The catalog shows average ratings. Administrators can hide, restore or delete reviews.

These features were added after P2. Counting them toward the final grade requires written course approval.

## Run locally

Use Node.js 24+ with npm and MySQL 8.4+ with its client tools. Run the scripts from the `ByteTech` repository root.

```sh
./start-app.sh
```

This starts or reuses MySQL, applies migrations and starts the API and storefront. Open [ByteTech](http://localhost:5173). The API runs on port 3000 by default.

- Use `./start-app.sh --seed` on an empty database to load the demo catalog and two delivery options. Reseeding can overwrite product edits and restore hidden items. It keeps existing accounts, orders and stock counts.
- Use `./start-app.sh --stripe` for sandbox payments. Install the Stripe CLI and set `STRIPE_SECRET_KEY` in the private root `.env` first. The launcher starts the webhook listener and supplies its signing secret to the API. You can combine both options with `./start-app.sh --seed --stripe`. [Payment setup and demo order](backend/api.md#stripe-sandbox)

You can browse, sign in, manage the cart and place orders without `--stripe`. Local payment confirmation and stock deduction need webhook forwarding.

Press Ctrl+C once to stop the storefront, API and optional Stripe listener. MySQL stays running.

On first run, the database script creates a private `.env` with a generated `DB_PASSWORD`. It reuses an existing MySQL account and database or creates them and applies the migrations. If you already have the app account, put its actual password in `DB_PASSWORD`. If provisioning requires a MySQL administrator password, set `DB_SETUP_USER` and `DB_SETUP_PASSWORD` in `.env` and rerun the script. No manual SQL is needed.

The script can start Homebrew MySQL on macOS. For other installations, start MySQL using your system’s service manager. For a private instance, set `DB_SOCKET` and `BYTETECH_MYSQL_DEFAULTS_FILE` in `.env` to the socket and MySQL configuration paths.

### Run services separately

Run `./start-db.sh` once to prepare MySQL and the backend dependencies. Add `--seed` for demo data. Use `./start-db.sh --server-only` to start MySQL alone. Then use separate terminals for the services you need.

- `./start-backend.sh` starts only the Express API. Check [database readiness](http://localhost:3000/api/v1/ready).
- `./start-frontend.sh` starts only the React storefront. It needs the API for data and sign-in.
- `./start-stripe.sh` forwards sandbox webhooks. For this separate setup, set the listener’s signing secret in `STRIPE_WEBHOOK_SECRET` in the root `.env` and restart the API.

### Demo accounts

The seed creates products and delivery options but no accounts. Register a customer in the storefront and save an address on **Your account**, or add one during checkout. For the administrator, register a second account and run this from the root using that account’s email.

```sh
npm --prefix backend run user:role -- admin@example.com
```

Log in again and use the **Admin** link in the header. Pass `customer` as a second argument to make the account a customer again.

### Tests and clearing data

- **A12 tests.** Run `npm test` with MySQL running. It creates a separate test database on first use and runs the API and MySQL tests. [Test configuration](backend/api.md#verification)
- **Clear local data.** Stop the app, run `./start-db.sh` to ensure MySQL and migrations are ready, then run `./clear-db.sh` and type the displayed database name. The script empties all 16 application tables, including accounts, orders and catalog data. It keeps the schema, migration history and uploaded photos. Run `./start-app.sh --seed` to reload demo data.

We used ChatGPT Codex and Claude Code for development, testing and documentation.
