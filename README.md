# ByteTech

ByteTech is a computer hardware and software store built with React, Express and MySQL.

- **A1 · Catalog.** Browse 34 seeded products in five categories, with product pages, images, RON prices and stock.
- **A2 · Search.** Search by product name and see when nothing matches.
- **A3 · Cart.** Add, update and remove items. The server checks stock and calculates the total. The cart persists after logout.
- **A4 · Accounts.** Register, log in, log out and save delivery addresses.
- **A6 · Sandbox payments.** Pay an existing order in RON using Stripe Checkout. A signed webhook confirms payment. [Stripe setup and test order](backend/api.md#stripe-sandbox)
- **A7 · Stock.** Payment reserves stock, confirmation deducts it, and cancellation restores a paid order’s stock. [Stock and checkout integration](backend/api.md#stock-management)
- **A10 · Security.** The server validates input and protects browser writes and admin access. [API and frontend integration](backend/api.md#frontend-handoff)

## Run locally

Use Node.js 24+ with npm and MySQL 8.4+ with its client tools. Run the scripts from the `ByteTech` repository root.

### First-time setup

1. Run `./start-db.sh --server-only`. It creates a private `.env` from the example if needed. It can start a standard Homebrew MySQL service or reuse a running server. For other installations, start MySQL through your system’s service manager.
2. If the ByteTech database and user are new, open MySQL as an administrator with `mysql -u root -p` and run the SQL below. Use `-h 127.0.0.1` for TCP or `--socket="/path/to/mysql.sock"` for a custom socket. Choose a local password, then set the same password in `DB_PASSWORD` in `.env`. Use `exit` to leave the MySQL prompt.

```sql
CREATE DATABASE bytetech CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
CREATE USER 'bytetech'@'localhost' IDENTIFIED BY 'your_local_password';
GRANT ALL PRIVILEGES ON bytetech.* TO 'bytetech'@'localhost';
```

3. Run `./start-db.sh --seed` to apply the migrations and load the sample catalog. After an empty reset, this also restores the Standard and Express delivery options. Use `./start-db.sh` alone to skip seeding.

For a custom socket, set `DB_SOCKET` in `.env`. To start a private MySQL instance, pass the path to its existing `my.cnf` in `BYTETECH_MYSQL_DEFAULTS_FILE`. The start script also recognizes the local ByteTech MySQL configuration in `~/Library/Application Support/ByteTech/` on Mac.

### Daily startup

```sh
./start-db.sh
./start-app.sh
```

The database script applies any pending migrations. The app script starts Express on port 3000 and the storefront on port 5173. Open [ByteTech](http://localhost:5173). Press Ctrl+C to stop the app. MySQL keeps running and keeps its data.

For local sandbox payments, add your Stripe sandbox key to `.env` and run `./start-stripe.sh` in a second terminal. The key lets Express create Checkout sessions on Stripe. The script runs the Stripe CLI to forward signed payment and expiry events to your local API. Copy the listener’s signing secret into `STRIPE_WEBHOOK_SECRET` and restart the app when it changes. [Stripe setup and demo order](backend/api.md#stripe-sandbox)

**A12 · Tests.** With a separate MySQL test database configured, run `TEST_DB_DATABASE=bytetech_test npm test` from the root to run the backend and MySQL integration suites together. [Test database setup](backend/api.md#verification)

ChatGPT Codex assisted with backend implementation, testing, and documentation. The team also used Claude Code.
