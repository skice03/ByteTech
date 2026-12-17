# ByteTech API reference

The Express/MySQL API serves the catalog (A1), product-name search (A2), persistent carts (A3), accounts with saved delivery addresses (A4), checkout (A5), Stripe sandbox payments (A6), stock management (A7), order history (A8) and administration (A9). A10 protects every API and administration route. All amounts are in RON.

## Database setup

For automatic MySQL account and database setup, migrations, optional seed data and clearing local data, follow the [project README](../README.md#run-locally).

`.env` is local and ignored by Git. `.env.example` contains public example values, not live credentials. `CORS_ORIGIN` must be the exact frontend origin, normally `http://localhost:5173`, with no trailing slash. `SESSION_TTL_HOURS` defaults to 24 (allowed: 1–168); existing configuration files can omit it. `NODE_ENV=production` enables Secure cookies and requires HTTPS. An optional `DB_SOCKET` can select a local Unix socket instead of TCP.

The backend needs the original MySQL password, Stripe test key and webhook signing secret to use those services. Customer login passwords are hashed with Argon2id and stored in MySQL. The optional MySQL setup credentials can be removed from `.env` once the app and test databases are provisioned.

Migration 001 creates the account, catalog and cart tables. Migration 002 adds orders, payment records and Standard and Express delivery at 12.00 and 20.00 RON. Migration 003 adds one stock reservation per order-item group. Migration 004 adds product creation timestamps and the reviews table. Products already in the database share the migration timestamp and use their IDs to break ties. Rerunning the catalog seed preserves the quantities of existing products.

When upgrading an A6 database, settle any pending Checkout attempts through the A6 API before stopping it and running `npm --prefix backend run db:migrate` from the root. Migration 003 checks this before creating the table because those sessions opened without stock reservations. Previously paid orders keep their existing inventory history.

`_schema_migrations` is internal migration bookkeeping. Running `db:migrate` again skips applied files and checks their checksums. Add a new numbered SQL file for subsequent changes. MySQL DDL commits implicitly: if a migration partially fails, inspect the affected tables before retrying. This initial migration expects an empty application database; it does not convert a database manually created from the full design.

The API opens MySQL connections on demand. `/ready` checks connectivity, so run the migration before using account/cart endpoints even if readiness succeeds.

## API contract for React

Base URL: `http://localhost:3000/api/v1`. Requests and responses use JSON. User IDs come from the authenticated session, never request input. IDs and quantities are JSON numbers; money is a two-decimal JSON string in RON (`"12.99"`).

| Method | Path | Access | Request / response |
| --- | --- | --- | --- |
| GET | `/` | Public | API name/version. |
| GET | `/health` | Public | Server liveness. |
| GET | `/ready` | Public | MySQL connectivity; 503 if unavailable. |
| GET | `/auth/csrf` | Public or signed in | Sets a CSRF cookie and returns `{ csrfToken, userId }`. Guests receive `userId: null`. |
| POST | `/auth/register` | Public + CSRF | `{ firstName, lastName, email, password }` → 201 `{ user }`. |
| POST | `/auth/login` | Public + CSRF | `{ email, password }` → `{ user, csrfToken }` and session cookies. |
| POST | `/auth/logout` | Signed in + CSRF | Send `{}` → 204, no response body. |
| GET | `/users/me` | Signed in | `{ user: { id, email, firstName, lastName, role } }`. |
| GET | `/addresses` | Signed in | `{ addresses: [...] }`, only the current user's saved addresses. |
| POST | `/addresses` | Signed in + CSRF | Address fields below → 201 `{ address }`. |
| DELETE | `/addresses/:addressId` | Signed in + CSRF | Remove the current account’s address link. Returns 204, or 404 for an unsaved address. |
| GET | `/categories` | Public | `{ categories: [{ id, name, productCount, previewImage }] }` lists active categories by name. Each preview uses the first active product with an image, or null if none has an image. |
| GET | `/categories/:categoryId` | Public | `{ category: { id, name } }`; 404 if missing or inactive. |
| GET | `/products?categoryId=&page=` | Public | Both parameters optional → `{ products, pagination }`, 24 per page. |
| GET | `/products/search?q=&page=` | Public | A case-insensitive substring of the product name (1–200 characters). Uses the same pagination and visibility as the catalog. No matches gives 200 and an empty list. |
| GET | `/products/:productId` | Public | `{ product }` with description and all images; 404 if missing or inactive. |
| GET | `/products/:productId/reviews?page=` | Public | Visible reviews, pagination and the current user's `canReview` flag. Each review includes `isMine`. |
| POST | `/products/:productId/reviews` | Buyer with a delivered order + CSRF | `{ rating, comment? }` → 201 `{ id }`. |
| GET | `/users/me/reviews?page=` | Signed in | The current account’s reviews, including hidden reviews and reviews of unlisted products. |
| DELETE | `/users/me/reviews/:reviewId` | Signed in + CSRF | Delete the current account’s review and rating. Returns 204, or 404 if missing or owned by another user. |
| GET | `/admin/reviews?page=` | Admin | All reviews with product details and `isHidden`. |
| PATCH | `/admin/reviews/:id` | Admin + CSRF | `{ isHidden: true }` to hide or `false` to restore. Returns 204. |
| DELETE | `/admin/reviews/:id` | Admin + CSRF | Permanently remove the review and rating. Returns 204. |
| GET | `/cart` | Signed in | `{ cart, cartVersion }`. Send the returned version when submitting the reviewed cart. |
| GET | `/shipping-methods` | Public | `{ shippingMethods: [{ id, name, cost, currency }] }`, active methods, cheapest first. |
| POST | `/checkout` | Signed in + CSRF | `{ addressId, shippingMethodId, checkoutKey, cartVersion? }` → 201 `{ order, created: true }`, or 200 with the existing order for a repeated key. |
| GET | `/orders` | Signed in | `{ orders: [...] }`, the current customer's orders, newest first. |
| GET | `/orders/:id` | Owner | `{ order }` with items, delivery and totals from the order snapshot. 404 for another customer's order. |
| POST | `/cart/items` | Signed in + CSRF | `{ productId, quantity }` adds/increments → 201 `{ cart }`. |
| PATCH | `/cart/items/:productId` | Signed in + CSRF | `{ quantity }` sets the absolute quantity → `{ cart }`. |
| DELETE | `/cart/items/:productId` | Signed in + CSRF | No body needed; removes the line → `{ cart }`. Repeating is safe. |
| GET | `/admin/session` | Admin | Returns `{ user }` for a current administrator session. |
| GET | `/admin/orders?status=&page=` | Admin | `{ orders, pagination }`, 25 per page, optional status filter. |
| GET | `/admin/orders/:id` | Admin | `{ order }` with customer, payments, stock state and `allowedTransitions`. |
| PATCH | `/admin/orders/:id/status` | Admin + CSRF | `{ status: "shipped" \| "delivered" \| "cancelled" }` → `{ order: { id, status } }`. |
| GET, POST | `/admin/categories` | Admin (+ CSRF) | List all categories with product counts; create `{ name, isActive? }`. |
| GET | `/admin/categories/:id` | Admin | `{ category: { id, name, isActive, productCount } }`, including hidden products in the count. |
| PATCH | `/admin/categories/:id` | Admin + CSRF | `{ name?, isActive? }`. |
| DELETE | `/admin/categories/:id` | Admin + CSRF | Hide the category and its products (200), or add `?permanent=true` to delete an empty category (204). |
| GET, POST | `/admin/products?q=&categoryId=&page=` | Admin (+ CSRF) | List all products, including hidden ones, with on-hand, reserved and available stock; create a product. |
| GET, PATCH | `/admin/products/:id` | Admin (+ CSRF) | Read or change `{ categoryId, name, description, price, stockQuantity, isActive }`. |
| DELETE | `/admin/products/:id` | Admin + CSRF | Hide the product (200), or add `?permanent=true` to delete a product with no orders (204). |
| POST | `/admin/products/:id/images` | Admin + CSRF | `multipart/form-data` with `image` (PNG, JPEG or WebP, ≤ 2 MB) and optional `altText` → 201 `{ product }`. |
| POST | `/admin/products/:id/images/:imageId/primary` | Admin + CSRF | Send `{}`; makes the image the product's main image. |
| DELETE | `/admin/products/:id/images/:imageId` | Admin + CSRF | Removes the image (and the uploaded file). |

Registration trims names, lowercases/trims email and always creates a customer. Passwords are 15–128 characters, are not trimmed, and are stored only as Argon2id hashes. Registration does not log in automatically. Login and registration each allow 20 attempts per IP per 15 minutes, using process-local rate-limit counters.

Sessions are random opaque tokens in HttpOnly, SameSite=Lax cookies. MySQL holds only session/CSRF hashes and a fixed expiry. Login rotates tokens, logout deletes the current session, and expiry requires login again. Cart/address records remain. Authenticated sessions survive API restarts. An anonymous CSRF challenge expires after 30 minutes and must be fetched again after an API restart.

The storefront sends cookies with `credentials: 'include'`. Before each write it fetches `/auth/csrf` and sends the current token in `X-CSRF-Token`, including after login and page reloads. JSON bodies use `Content-Type: application/json`. Browser writes must come from `CORS_ORIGIN`. A command-line client must send that `Origin` explicitly and retain the cookies. The session cookie is HttpOnly.

```js
const base = 'http://localhost:3000/api/v1';
let { csrfToken } = await fetch(`${base}/auth/csrf`, {
  credentials: 'include'
}).then(response => response.json());

const response = await fetch(`${base}/auth/login`, {
  method: 'POST', credentials: 'include',
  headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
  body: JSON.stringify({ email, password }) // Values from the login form.
});
const result = await response.json();
if (response.ok) csrfToken = result.csrfToken;
// Check response.ok on every request and display result.error for failures.
```

Save an address using these fields:

```json
{
  "recipientName": "Example Customer",
  "phone": "+40 712 345 678",
  "addressLine": "Example Street 10, apartment 2",
  "city": "Bucharest",
  "region": "Bucharest",
  "postalCode": "010101"
}
```

Family accounts saving the same location share one `user_addresses` row. Each has its own `user_address_links` row with recipient/phone. A save updates only the current account’s contact. Deletion removes the shared location only when the last account unlinks it. Existing orders keep their saved delivery details. Responses include the physical address `id`. Arbitrary user IDs, address IDs, roles and other unsupported input fields are rejected.

Cart writes return the following structure. A cart read also includes a top-level `cartVersion`.

```json
{
  "cart": {
    "items": [{
      "productId": 1, "name": "Example Keyboard", "imageUrl": "/images/keyboard.png",
      "unitPrice": "12.99", "quantity": 2, "lineTotal": "25.98",
      "stockQuantity": 10, "isAvailable": true
    }],
    "itemCount": 2, "total": "25.98", "currency": "RON"
  }
}
```

The server reads current product prices and calculates totals using decimal arithmetic. `itemCount` is the total quantity, not the number of distinct products. Adding an existing product increments its quantity; PATCH replaces it. Quantity must be a positive integer. Remove lines with DELETE. There is one cart row per user/product pair.

Adds and updates lock the product and cart row and compare the resulting quantity against on-hand stock minus active reservations. Catalog and cart responses expose that available quantity as `stockQuantity`. GET preserves saved lines that later become unavailable and returns `isAvailable: false` for them. Saved orders acquire reservations at checkout or when payment starts.

A product list response looks like this. Lists show active products in active categories, ordered by ID. A page past the end returns an empty `products` array. Unknown query parameters, `page` values outside 1–10000 and malformed IDs return 400; an unknown or inactive `categoryId` returns 404.

```json
{
  "products": [{
    "id": 1, "name": "14\" Ultrabook, 16 GB RAM, 512 GB SSD", "price": "4299.00", "currency": "RON",
    "stockQuantity": 12, "isAvailable": true, "category": { "id": 1, "name": "Laptops" },
    "image": { "url": "/images/products/ultrabook-14.svg", "altText": "Illustration of the 14\" Ultrabook, 16 GB RAM, 512 GB SSD" }
  }],
  "pagination": { "page": 1, "pageSize": 24, "totalItems": 34, "totalPages": 2 }
}
```

`GET /products/:productId` returns the same fields plus `description` and an ordered `images` array of `{ url, altText }` in place of `image`. `isAvailable` is `stockQuantity > 0`. Image URLs are paths served by the React app.

Errors use `{ error: "message", fields?: { ... } }`. Handle: 400 invalid input/JSON, 401 login required/invalid credentials, 403 invalid origin/CSRF, 404 missing product/cart line/route, 409 duplicate email/insufficient stock/unavailable product, 413 body over 100 KB, 415 incorrect content type, 429 too many attempts, 503 unavailable/unmigrated database, and generic 500. Protected responses use `Cache-Control: no-store`.

## Filters and reviews (B1 and B3)

Both `GET /products` and `GET /products/search` accept `categoryId`, inclusive `minPrice` and `maxPrice` in RON (up to two decimal places), `availability` (`in-stock` or `out-of-stock`), `sort` (`price-asc`, `price-desc`, `newest` or `oldest`) and `page`. Availability accounts for active reservations. Filters apply before pagination. For example, `/products/search?q=mouse&minPrice=100&maxPrice=200&availability=in-stock&sort=price-asc`.

Product lists and details return `averageRating` (rounded to one decimal, null if unrated) and `reviewCount`. Each buyer, including an administrator, can have one review per product. The qualifying purchase must belong to that same account. Only a delivered order qualifies for posting a review or counting it in public ratings. A rating must be an integer from 1 through 5. The optional comment allows up to 1000 characters. The API derives the author from the session and displays the first name and last initial.

Review lists show ten entries per page, newest first. Hiding a review removes it from public lists and averages while preventing a duplicate. Deletion frees the buyer to review again. Use the Reviews tab at `/admin/reviews` for moderation.

## Verification

From the root, `npm --prefix backend test` covers catalog pagination, product-name search, account sessions, CSRF, shared-address privacy, cart ownership, stock limits, RON totals, checkout and admin input validation, status transitions and image type detection.

Run `npm test` from the repository root with MySQL running. Setup uses the same connection settings as the app and prepares a separate schema named after `DB_DATABASE` with `_test` appended. To override that name, set `TEST_DB_DATABASE` to a distinct database ending in `_test`. To use a dedicated test login, override `DB_USER` and `DB_PASSWORD` when running the tests. The one-time MySQL administrator credentials in `.env` are used only if setup needs them.

The integration suite checks migration reruns, SQL persistence, concurrent writes, foreign keys, unique constraints and the seeded catalog through the API. The test catalog stays in the test schema. Tests remove their temporary customer and order fixtures.

`test/integration/checkout.test.js` covers checkout failures that keep the cart, concurrent duplicate submissions creating one order, two customers competing for the last unit, delivery choice changing the total, owner-only history that survives catalog edits, admin access (401/403), stock edits below active holds, status transitions, image uploads and permanent catalog deletion. The review suite checks both roles, delivery eligibility, duplicate submissions, moderation and visible averages.

Payment and stock tests cover signed confirmations, session retries, concurrent attempts for the last unit, repeated webhooks, expiration and an administrator cancellation. The automated gateway simulates Stripe’s Checkout API. Use the sandbox procedure below for a real hosted Checkout test.

## Stripe sandbox

1. Select a sandbox in the Stripe Dashboard. Copy its secret key (`sk_test_…`) to `STRIPE_SECRET_KEY` in the repository-root `.env`. Hosted Checkout uses the URL returned by the backend. [Stripe API keys](https://docs.stripe.com/keys)
2. Install the Stripe CLI and start ByteTech with webhook forwarding from the repository root. The launcher passes the local listener’s signing secret to the API automatically. Add `--seed` if you need demo products and delivery methods. [Install the CLI](https://docs.stripe.com/stripe-cli/install) · [Local webhook forwarding](https://docs.stripe.com/cli/listen)

   ```sh
   ./start-app.sh --stripe
   ```

3. Sign in, add a product to your cart and choose **Proceed to checkout**. Save or select an address, choose delivery, review the total and click **Place order**. The payment page displays the new order number.

4. Click **Pay with Stripe**. Try the decline card `4000 0000 0000 0002`. The order stays **Unpaid** and Checkout allows another attempt. Then try `4242 4242 4242 4242`, a future expiry and any three-digit CVC. After the CLI reports HTTP 200 for `checkout.session.completed`, the order page should show **paid**. Use **Refresh status** if the redirect arrived first. [Stripe test cards](https://docs.stripe.com/testing)

### Checkout integration

| Method | Route under `/api/v1` | Access and result |
| --- | --- | --- |
| POST | `/orders/:id/payment-session` | Owner + CSRF. Send `{}` to receive `{ url }` for hosted Checkout. |
| GET | `/orders/:id/payment` | Owner. Returns `{ order: { id, orderNumber, status, total } }`. |
| POST | `/webhooks/stripe` | Stripe signature on the raw request body. Returns 200 after committing a recognized event or ignoring an unrelated one. |

`POST /checkout` (A5) creates the order and its frozen lines in one transaction from the customer's cart, owned address and selected delivery method, then the storefront opens `/orders/<id>/payment`. Starting payment is a second, separate call to the session endpoint. The order total includes delivery. To test A6 separately, sign in, save an address and run `npm --prefix backend run payment:demo-order -- customer@example.com` with that customer’s email. Open the printed link as the same customer.

ByteTech reuses a pending attempt and its Stripe idempotency key. A decline leaves the session available for retry. A signed expiration closes the attempt so the customer can start another. A signed paid completion must match the order, attempt, session, amount and RON currency. Its event receipt, successful payment, stock deduction and order update commit together. The return URL reads the persisted order status. [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment)

If the API reports that an old attempt needs reconciliation, check the sandbox payment and event history for the order number before retrying. ByteTech stops reissuing an unbound session creation near Stripe’s 24-hour idempotency window to avoid a second charge. [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## Stock management

- Before opening Stripe Checkout, the API locks the order and then the products in ascending ID order. It adds up each product’s requested quantity across all order-item groups and reserves stock in the same transaction as the payment attempt. A shortage returns HTTP 409.
- A confirmed payment consumes the holds and decreases on-hand stock once. An expired Stripe session releases the holds. If expiry delivery was missed, starting payment again retrieves the previous session from Stripe and releases its holds after Stripe reports it expired. A checkout hold with no pending attempt stops counting at its deadline. A pending attempt keeps its hold until Stripe confirms expiry or payment.
- `PATCH /api/v1/admin/orders/:id/status` accepts `{"status":"cancelled"}` with an admin session and CSRF token. A paid order with a recorded deduction restores exactly those quantities once. A new order can be cancelled once it has no pending payment. For an open Stripe attempt, expire the Checkout Session in Stripe and let its webhook reach ByteTech before retrying cancellation. The stock cancellation endpoint leaves the Stripe payment record intact. [Expire a Checkout Session](https://docs.stripe.com/api/checkout/sessions/expire)

## Frontend handoff

The storefront already uses `apiRequest` for JSON reads and `apiWrite` for JSON mutations. Both send the HttpOnly session cookie via `credentials: 'include'`. Writes fetch a CSRF token from `/auth/csrf` and send it as `X-CSRF-Token`. The API validates the configured origin, request fields and IDs, uses bound SQL parameters, and derives identity, ownership and role from the session. Stripe uses a signed webhook on the raw request body.

For signed-in forms call `apiWrite(method, path, data, user.id)` with the account shown on screen. The helper checks it against the current CSRF response before sending the write. A login or logout in another tab refreshes the storefront. Anonymous registration and login use the default of `null`.

### Administration access

- Link to `/admin` with a browser navigation so the storefront server checks access before serving the page. Put admin screens under that prefix. An admin layout should also check `GET /api/v1/admin/session` before rendering nested routes reached through client-side navigation. The API returns `401` for a missing or expired session and `403` for a signed-in customer.
- The Vite development and preview servers use the same `VITE_API_URL` as the storefront to verify direct requests to `/admin` and nested pages. If the API is unavailable, the page server returns `503`. Keep the API and storefront on the same host for local sessions. A deployed frontend must check this permission before serving `/admin` routes.
- Add admin handlers to `backend/src/admin/routes.js` or to routers mounted there. The entire namespace requires an administrator, and all writes require CSRF. Apply `security.requireJsonWrite` to JSON-writing admin routes. An image-upload route can accept `multipart/form-data` under the same authorization and CSRF middleware, with its own file type and size validation. Use browser `FormData` and let the browser set the content type for that upload.
- For a local admin test, register an account and run `npm --prefix backend run user:role -- you@example.com`. Public registration always creates a customer.

### Checkout (A5)

- The storefront sends the address and delivery IDs, a per-page UUID (`checkoutKey`) and the `cartVersion` returned by `GET /cart`. The version covers product IDs, names, prices and quantities. A change during review returns 409 and the storefront reloads the cart for review. The storefront also sends `deliveryReview` with `recipientName`, `phone`, `methodName` and `cost`. A mismatch returns 409. The server always uses its own delivery data and prices. Older clients can omit both checks.
- The server checks the customer's address link and delivery method. Checkout and payment both validate the full server-calculated total, including delivery, against the app's range of 0.01–999,999.99 RON. An unsupported amount returns 409 before an order or reservation is created.
- In a `READ COMMITTED` transaction, checkout locks products in ascending ID order followed by cart rows, checks availability, saves one order-item group per line and calls `reserveOrderStock(tx, orderId)`. It removes only purchased products from that customer's cart. Later additions survive and errors roll back the transaction.
- The order number is derived from the customer and `checkoutKey`, and it is unique. Retries with the same key return the existing order (HTTP 200, `created: false`). Each newly opened checkout page generates its own key.
- Errors: 401 guest, 403 missing CSRF, 400 invalid fields or a client-supplied total, 404 another customer's or unknown address, 409 empty cart, inactive delivery method, unavailable product or quantity above available stock.
- Reservations last 24 hours without a pending payment, as described under stock management.

### Order history (A8)

`GET /orders` and `GET /orders/:id` read product names, unit prices, quantities, delivery method and address from the order's own snapshot columns, so later catalog edits never change a past order. Another customer's order returns 404, the same as a missing one. The React pages are `/orders` and `/orders/:id`. The payment page also shows the order's details and re-reads the saved status every 2 seconds (up to 10 times) after returning from Stripe.

### Administration (A9)

- All admin handlers are mounted under the guarded router in `backend/src/admin/routes.js`. Guests get 401, customers 403, and every write needs CSRF. JSON routes use `requireJsonWrite`. The image upload uses `multipart/form-data`.
- Status changes follow Paid → Shipped → Delivered. A repeated identical change succeeds without changing anything. `paid` is refused with 400, because only the verified Stripe webhook marks an order Paid. Cancellation reuses the existing transaction: a New order without an open Checkout session releases its holds, and a Paid order restores its deducted stock once. Shipped and delivered orders cannot be cancelled.
- A stock edit takes the product lock and is refused with 409 if the new on-hand quantity is below the units held by active reservations.
- Product and category DELETE requests need no body. By default each sets `isActive` to false and can be repeated. Administrators can still read hidden records and restore them with `PATCH` and `{ "isActive": true }`. Restoring a category preserves each product's individual visibility. Historical orders keep their original details. Invalid IDs return 400 and missing records return 404.
- For permanent deletion append `?permanent=true` to either catalog DELETE endpoint. Success returns 204. A nonempty category (including hidden products) or a product referenced by any order returns 409. Deleting a product removes its images and cart entries.
- Uploaded images are checked by their file signature (PNG, JPEG, WebP; SVG is refused), limited to 2 MB and 8 per product, stored as random file names in `backend/uploads/products/` (ignored by Git; override with `UPLOAD_DIR`) and served by the API at `/uploads/products/…`. The Vite development and preview servers proxy `/uploads` to the API, so image URLs stay relative.
- Admin pages: `/admin` (orders, filter by status), `/admin/orders/:id`, `/admin/products`, `/admin/products/new`, `/admin/products/:id` (details, stock, visibility, images) `/admin/categories` and `/admin/reviews`. The header shows **Admin** only to administrators and links to it with a full page load, so the storefront server checks access first. The admin layout re-checks `/admin/session` on client-side navigation.
- To make a local account an administrator, register it in the storefront and run `npm --prefix backend run user:role -- you@example.com` from the root. Pass `customer` as a second argument to undo it.
