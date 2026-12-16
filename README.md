# ByteTech

ByteTech is a computer hardware and software store built with React, Express and MySQL.

- **A1 · Catalog.** Browse 34 seeded products in five categories, with product pages, images, RON prices and stock.
- **A2 · Search.** Search by product name and see when nothing matches.
- **A3 · Cart.** Add, update and remove items. The server checks stock and calculates the total. The cart persists after logout.
- **A4 · Accounts.** Register, log in, log out and save delivery addresses.
- **A5 · Checkout.** Go from cart to address, delivery method (Standard 12 RON or Express 20 RON) and review. The server calculates the total, saves the order, reserves its stock and empties the cart in one transaction. A repeated submission returns the same order. [Checkout details](backend/api.md#checkout-a5)
- **A6 · Sandbox payments.** Pay an existing order in RON using Stripe Checkout. A signed webhook confirms payment. [Stripe setup and test order](backend/api.md#stripe-sandbox)
- **A7 · Stock.** Checkout reserves stock, confirmation deducts it, and cancellation restores a paid order’s stock. [Stock and checkout integration](backend/api.md#stock-management)
- **A8 · Order history.** Customers see their own orders with date, products, quantities, total and status, as they were when ordered. [Order history](backend/api.md#order-history-a8)
- **A9 · Administration.** Administrators manage products, categories, stock and product images, filter orders by status and move paid orders to Shipped and Delivered or cancel them. [Administration](backend/api.md#administration-a9)
- **A10 · Security.** The server validates input and protects browser writes and admin access. [API and frontend integration](backend/api.md#frontend-handoff)
- **A11 · Responsive design.** Every page, including checkout, order history and the admin screens, fits a 360 px wide phone screen without horizontal scrolling.
- **A12 · Tests.** `npm test` runs the API and MySQL suites. [Test configuration](backend/api.md#verification)

The team chose not to pursue the optional bonus requirements.

## Run locally

Use Node.js 24+ with npm and MySQL 8.4+ with its client tools. Run the scripts from the `ByteTech` repository root.

### Start the database and app

```sh
./start-db.sh --seed
./start-app.sh
```

Open [ByteTech](http://localhost:5173). The API runs on port 3000. Use `--seed` for the demo catalog and the two delivery options. On later starts, run `./start-db.sh` alone to keep your data. Ctrl+C in the app terminal stops the storefront and API.

On first run, the database script creates a private `.env` with a generated `DB_PASSWORD`. It reuses an existing MySQL account and database or creates them and applies the migrations. If you already have the app account, put its actual password in `DB_PASSWORD`. If provisioning requires a MySQL administrator password, set `DB_SETUP_USER` and `DB_SETUP_PASSWORD` in `.env` and rerun the script. No manual SQL is needed.

The script can start Homebrew MySQL on macOS. For other installations, start MySQL using your system’s service manager. For a private instance, set `DB_SOCKET` and `BYTETECH_MYSQL_DEFAULTS_FILE` in `.env` to the socket and MySQL configuration paths.

### Demo accounts

The seed creates products and delivery options but no accounts. Register a customer in the storefront and save an address on **Your account**, or add one during checkout. For the administrator, register a second account and run this from the root:

```sh
npm --prefix backend run user:role -- admin@example.com
```

Log in again and use the **Admin** link in the header. Pass `customer` as a second argument to make the account a customer again.

### Payments, tests and clearing data

- **Stripe sandbox.** Set `STRIPE_SECRET_KEY` to the actual test API key and run `./start-stripe.sh` in another terminal. Copy the listener’s signing secret into `STRIPE_WEBHOOK_SECRET` and restart the API. Keep both values in the private root `.env`. [Payment setup and demo order](backend/api.md#stripe-sandbox)
- **A12 tests.** Run `npm test` with MySQL running. It creates a separate test database on first use and runs the API and MySQL tests. [Test configuration](backend/api.md#verification)
- **Clear local data.** Stop the app and Stripe listener, run `./clear-db.sh` and type the displayed database name. This empties all 15 application tables, including accounts, orders, products and delivery options. It keeps the schema and migration history. Run `./start-db.sh --seed` to reload demo data. Product photos uploaded in the admin panel stay in `backend/uploads/`; delete that folder to remove them as well.

ChatGPT Codex assisted with backend implementation, testing, and documentation. The team also used Claude Code. Claude (Anthropic) assisted with the A5 checkout, A8 order history, A9 administration and A11 responsive work, including the related API routes, tests and documentation.
