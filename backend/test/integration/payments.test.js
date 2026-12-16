import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Stripe from 'stripe';
import { createApp } from '../../src/app.js';
import { readConfig, testDatabaseName } from '../../src/config.js';
import { createDatabase, withTransaction } from '../../src/database.js';
import { migrate } from '../../scripts/migrate.js';
import { sandboxStripe } from '../../src/payments/stripe.js';
import { reserveOrderStock } from '../../src/stock/store.js';
import { client } from '../helpers.js';

const name = testDatabaseName();
test('signed sandbox callbacks, concurrent reservations and cancellation preserve order inventory', async () => {
  const options = readConfig({ ...process.env, DB_DATABASE: name }).database;
  await migrate(options);
  const db = createDatabase(options);
  const secret = 'whsec_' + randomUUID();
  const sessions = new Map();
  const gateway = {
    ...sandboxStripe('sk_test_fixture', secret),
    async createSession(params, key) {
      if (!sessions.has(key)) sessions.set(key, {
        id: 'cs_test_' + key, url: 'https://checkout.stripe.com/test/' + key, status: 'open', livemode: false,
        mode: params.mode, metadata: params.metadata, client_reference_id: params.client_reference_id,
        amount_total: params.line_items[0].price_data.unit_amount, currency: params.line_items[0].price_data.currency
      });
      return sessions.get(key);
    },
    retrieveSession(id) { return [...sessions.values()].find(s => s.id === id); }
  };
  const app = createApp({ db, gateway }), buyer = client(app), other = client(app), admin = client(app);
  const emails = Array.from({ length: 3 }, () => randomUUID() + '@example.test');
  const orders = [];
  let categoryId, productId, secondProductId;
  async function deliver(session, type, id = 'evt_' + randomUUID()) {
    const rawBody = JSON.stringify({ id, type, livemode: false, data: { object: session } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: rawBody, secret });
    return client(app).request('POST', '/webhooks/stripe', undefined, { rawBody, headers: { 'stripe-signature': signature, origin: '' } });
  }
  async function createOrder(owner, groupQuantities = [1], groupProducts = groupQuantities.map(() => productId)) {
    const quantity = groupQuantities.reduce((total, units) => total + units, 0);
    const [order] = await db.execute(`INSERT INTO orders (order_number,user_id,shipping_method_id,shipping_method_name,subtotal,
      shipping_cost,total,recipient_name,phone,address_line,city,region,postal_code)
      SELECT ?,?,id,name,? * 12.99,cost,cost + ? * 12.99,
        'Test','0700000000','Test street','Test','Test','12345'
      FROM shipping_methods WHERE name='Standard'`, ['BT-' + randomUUID(), owner, quantity, quantity]);
    orders.push(order.insertId);
    for (const [index, units] of groupQuantities.entries()) {
      const [group] = await db.execute('INSERT INTO order_items (order_id) VALUES (?)', [order.insertId]);
      await db.execute(`INSERT INTO order_item_products (order_item_id,product_id,product_name,unit_price,quantity)
        VALUES (?,?,'Sandbox fixture',12.99,?)`, [group.insertId, groupProducts[index], units]);
    }
    return order.insertId;
  }
  const start = id => '/orders/' + id + '/payment-session';
  const cancel = (account, id) => account.mutate('PATCH', '/admin/orders/' + id + '/status', { status: 'cancelled' });
  async function onHand() {
    const [[row]] = await db.execute('SELECT stock_quantity FROM products WHERE id=?', [productId]);
    return row.stock_quantity;
  }
  async function available() {
    const result = await buyer.request('GET', '/products/' + productId);
    assert.equal(result.status, 200);
    return result.body.product.stockQuantity;
  }
  const passDeadline = id => db.execute(`UPDATE stock_reservations hold JOIN order_items item USING(order_item_id)
    SET hold.expires_at=UTC_TIMESTAMP() - INTERVAL 1 SECOND WHERE item.order_id=?`, [id]);
  try {
    const owner = (await buyer.register(emails[0])).body.user.id;
    const otherOwner = (await other.register(emails[1])).body.user.id;
    const adminId = (await admin.register(emails[2])).body.user.id;
    await db.execute("UPDATE users SET role='admin' WHERE id=?", [adminId]);
    const logins = await Promise.all([buyer.login(emails[0]), other.login(emails[1]), admin.login(emails[2])]);
    assert.deepEqual(logins.map(result => result.status), [200, 200, 200]);
    const [category] = await db.execute('INSERT INTO categories (name) VALUES (?)', ['Sandbox ' + randomUUID()]);
    categoryId = category.insertId;
    const [product] = await db.execute(`INSERT INTO products (category_id,name,description,price,stock_quantity)
      VALUES (?,'Sandbox fixture','Payment integration product',12.99,1)`, [categoryId]);
    productId = product.insertId;
    // Older versions could persist an order over the limit. Reject it before opening a payment.
    const oversized = await createOrder(owner);
    await db.execute('UPDATE orders SET subtotal = 999988.00, total = 1000000.00 WHERE id = ?', [oversized]);
    await db.execute(`UPDATE order_item_products line JOIN order_items item USING (order_item_id)
      SET line.unit_price = 999988.00 WHERE item.order_id = ?`, [oversized]);
    const rejected = await buyer.post(start(oversized), {});
    assert.equal(rejected.status, 409);
    assert.match(rejected.body.error, /999999\.99/);
    assert.equal(sessions.size, 0);
    assert.equal(await available(), 1);
    assert.equal((await cancel(admin, oversized)).status, 200);

    const orderId = await createOrder(owner);
    const competingId = await createOrder(otherOwner);
    const status = '/orders/' + orderId + '/payment';
    const read = async () => (await buyer.request('GET', status)).body.order.status;
    assert.equal((await other.post(start(orderId), {})).status, 404);
    assert.equal((await other.request('GET', status)).status, 404);
    assert.equal((await other.post('/cart/items', { productId, quantity: 1 })).status, 201);
    const results = await Promise.all([buyer.post(start(orderId), {}), buyer.post(start(orderId), {})]);
    assert.deepEqual(results.map(r => r.status), [200,200]);
    assert.equal(results[0].body.url, results[1].body.url);
    assert.equal(sessions.size, 1);
    const first = [...sessions.values()][0];
    assert.equal(first.amount_total, 2499);
    assert.equal(await onHand(), 1);
    assert.equal(await available(), 0);
    assert.equal((await other.request('GET', '/cart')).body.cart.items[0].isAvailable, false);
    assert.equal((await other.mutate('PATCH', '/cart/items/' + productId, { quantity: 1 })).status, 409);
    assert.equal((await other.post(start(competingId), {})).status, 409);
    assert.equal((await cancel(buyer, orderId)).status, 403);
    assert.equal((await cancel(admin, orderId)).status, 409);
    assert.equal((await deliver({ ...first, payment_status: 'unpaid' }, 'checkout.session.completed')).status, 200);
    assert.equal(await read(), 'new');
    await passDeadline(orderId);
    assert.equal(await available(), 0);
    first.status = 'expired';
    assert.equal((await buyer.post(start(orderId), {})).status, 409);
    assert.equal(await available(), 1);
    assert.equal((await buyer.post(start(orderId), {})).status, 200);
    assert.equal(sessions.size, 2);
    assert.equal((await deliver({ ...first, payment_status: 'unpaid' }, 'checkout.session.expired')).status, 200);
    assert.equal(await available(), 0);
    const paid = { ...[...sessions.values()][1], status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + randomUUID() };
    const eventId = 'evt_' + randomUUID();
    for (const wrong of [{ amount_total: 1 }, { currency: 'eur' }, { client_reference_id: '0' }, { id: 'cs_test_other' }]) {
      assert.equal((await deliver({ ...paid, ...wrong }, 'checkout.session.completed', eventId)).status, 400);
    }
    assert.equal(await read(), 'new');
    // Simulate delivery reaching the API before Stripe's session-creation response was saved.
    await db.execute('UPDATE payments SET stripe_checkout_session_id=NULL WHERE idempotency_key=?', [paid.metadata.attempt]);
    // The customer's session can end while the payment processor is confirming the order.
    assert.equal((await buyer.post('/auth/logout', {})).status, 204);
    assert.equal((await buyer.request('GET', status)).status, 401);
    assert.equal((await buyer.post(start(orderId), {})).status, 401);
    const repeats = await Promise.all([deliver(paid, 'checkout.session.completed', eventId), deliver(paid, 'checkout.session.completed', eventId)]);
    assert.deepEqual(repeats.map(r => r.status), [200,200]);
    assert.equal((await deliver(paid, 'checkout.session.completed')).status, 200);
    assert.equal((await buyer.login(emails[0])).status, 200);
    assert.equal(await read(), 'paid');
    assert.equal((await buyer.post(start(orderId), {})).status, 409);
    assert.equal(await onHand(), 0);
    const [[saved]] = await db.execute('SELECT status, stripe_payment_intent_id AS intent FROM payments WHERE stripe_checkout_session_id=?',[paid.id]);
    assert.deepEqual([saved.status,saved.intent], ['succeeded',paid.payment_intent]);
    const [[seen]] = await db.execute('SELECT COUNT(*) AS n FROM payment_events WHERE stripe_event_id=?',[eventId]);
    assert.equal(seen.n, 1);
    assert.equal((await admin.request('PATCH', '/admin/orders/' + orderId + '/status', { status: 'cancelled' })).status, 403);
    const cancellations = await Promise.all([cancel(admin, orderId), cancel(admin, orderId)]);
    assert.deepEqual(cancellations.map(result => result.status), [200, 200]);
    assert.equal(await read(), 'cancelled');
    assert.equal(await onHand(), 1);
    assert.equal((await deliver(paid, 'checkout.session.completed')).status, 200);
    assert.equal(await onHand(), 1);

    // Both buyers start distinct orders for the last unit concurrently.
    const anotherId = await createOrder(owner);
    const competingOrders = [[other, competingId], [buyer, anotherId]];
    const starts = await Promise.all(competingOrders.map(([account, id]) => account.post(start(id), {})));
    assert.deepEqual(starts.map(result => result.status).sort(), [200, 409]);
    const active = [...sessions.values()][2];
    assert.equal(await onHand(), 1);
    assert.equal(await available(), 0);
    assert.equal((await deliver({ ...active, status: 'expired', payment_status: 'unpaid' }, 'checkout.session.expired')).status, 200);
    assert.equal(await available(), 1);
    assert.equal((await cancel(admin, Number(active.client_reference_id))).status, 200);
    assert.equal(await onHand(), 1);

    // A product can occur across multiple purchased groups in the same order.
    const grouped = await createOrder(owner, [1, 1]);
    assert.equal((await buyer.post(start(grouped), {})).status, 409);
    await db.execute('UPDATE products SET stock_quantity=2 WHERE id=?', [productId]);
    assert.equal((await buyer.post(start(grouped), {})).status, 200);
    assert.equal(await available(), 0);
    const groupedSession = [...sessions.values()][3];
    const groupedPaid = { ...groupedSession, status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + randomUUID() };
    assert.equal((await deliver(groupedPaid, 'checkout.session.completed')).status, 200);
    assert.equal(await onHand(), 0);
    assert.equal((await cancel(admin, grouped)).status, 200);
    assert.equal(await onHand(), 2);
    const [[ledger]] = await db.execute('SELECT stock_deducted_at, stock_restored_at FROM orders WHERE id=?', [grouped]);
    assert.ok(ledger.stock_deducted_at && ledger.stock_restored_at);

    // Checkout can hold stock before Stripe is opened. An abandoned unpaid hold frees the units.
    const checkoutId = await createOrder(owner);
    await withTransaction(db, async tx => {
      await tx.execute('SELECT id FROM orders WHERE id=? FOR UPDATE', [checkoutId]);
      await reserveOrderStock(tx, checkoutId);
    }, { readCommitted: true });
    assert.equal(await available(), 1);
    await passDeadline(checkoutId);
    assert.equal(await available(), 2);
    assert.equal((await buyer.post(start(checkoutId), {})).status, 200);
    assert.equal(await available(), 1);

    // An unexpected inventory edit must roll back earlier deductions and leave the event retryable.
    const [second] = await db.execute(`INSERT INTO products (category_id,name,description,price,stock_quantity)
      VALUES (?,'Second sandbox fixture','Payment integration product',12.99,1)`, [categoryId]);
    secondProductId = second.insertId;
    const mixed = await createOrder(owner, [1, 1], [secondProductId, productId]);
    assert.equal((await buyer.post(start(mixed), {})).status, 200);
    const mixedSession = [...sessions.values()].find(session => session.client_reference_id === String(mixed));
    const mixedPaid = { ...mixedSession, status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + randomUUID() };
    const mixedEvent = 'evt_' + randomUUID();
    await db.execute('UPDATE products SET stock_quantity=0 WHERE id=?', [secondProductId]);
    assert.equal((await deliver(mixedPaid, 'checkout.session.completed', mixedEvent)).status, 409);
    assert.equal(await onHand(), 2);
    assert.equal((await buyer.request('GET', '/orders/' + mixed + '/payment')).body.order.status, 'new');
    await db.execute('UPDATE products SET stock_quantity=1 WHERE id=?', [secondProductId]);
    assert.equal((await deliver(mixedPaid, 'checkout.session.completed', mixedEvent)).status, 200);
    assert.equal(await onHand(), 1);
    assert.equal((await cancel(admin, mixed)).status, 200);
    assert.equal(await onHand(), 2);
  } finally {
    try {
      if (orders.length) {
        await db.query('DELETE e FROM payment_events e JOIN payments p ON p.id=e.payment_id WHERE p.order_id IN (?)', [orders]);
        await db.query('DELETE FROM payments WHERE order_id IN (?)', [orders]);
        await db.query('DELETE r FROM stock_reservations r JOIN order_items item USING(order_item_id) WHERE item.order_id IN (?)', [orders]);
        await db.query('DELETE line FROM order_item_products line JOIN order_items item USING(order_item_id) WHERE item.order_id IN (?)', [orders]);
        await db.query('DELETE FROM order_items WHERE order_id IN (?)', [orders]);
        await db.query('DELETE FROM orders WHERE id IN (?)', [orders]);
      }
      await db.query('DELETE FROM users WHERE email IN (?)', [emails]);
      if (productId) await db.execute('DELETE FROM products WHERE id=?', [productId]);
      if (secondProductId) await db.execute('DELETE FROM products WHERE id=?', [secondProductId]);
      if (categoryId) await db.execute('DELETE FROM categories WHERE id=?', [categoryId]);
    } finally { await db.end(); }
  }
});
