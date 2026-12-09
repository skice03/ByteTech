import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Stripe from 'stripe';
import { createApp } from '../../src/app.js';
import { readConfig } from '../../src/config.js';
import { createDatabase } from '../../src/database.js';
import { migrate } from '../../scripts/migrate.js';
import { sandboxStripe } from '../../src/payments/stripe.js';
import { client } from '../helpers.js';

const name = process.env.TEST_DB_DATABASE;
if (!name || !/^[a-zA-Z0-9_]+_test$/.test(name)) throw new Error('Use a dedicated TEST_DB_DATABASE ending in _test.');
test('signed sandbox callbacks and hosted sessions use durable, owner-scoped order state', async () => {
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
  const app = createApp({ db, gateway }), buyer = client(app), other = client(app);
  const email = randomUUID() + '@example.test', otherEmail = randomUUID() + '@example.test';
  let orderId;
  async function deliver(session, type, id = 'evt_' + randomUUID()) {
    const rawBody = JSON.stringify({ id, type, livemode: false, data: { object: session } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload: rawBody, secret });
    return client(app).request('POST', '/webhooks/stripe', undefined, { rawBody, headers: { 'stripe-signature': signature, origin: '' } });
  }
  try {
    const owner = (await buyer.register(email)).body.user.id;
    await buyer.login(email); await other.register(otherEmail); await other.login(otherEmail);
    const [order] = await db.execute(`INSERT INTO orders (order_number,user_id,shipping_method_id,shipping_method_name,subtotal,
      shipping_cost,total,recipient_name,phone,address_line,city,region,postal_code)
      SELECT ?,?,id,name,12.99,cost,12.99+cost,'Test','0700000000','Test street','Test','Test','12345'
      FROM shipping_methods WHERE name='Standard'`, ['BT-' + randomUUID(), owner]);
    orderId = order.insertId;
    const start = '/orders/' + orderId + '/payment-session', status = '/orders/' + orderId + '/payment';
    const read = async () => (await buyer.request('GET', status)).body.order.status;
    assert.equal((await other.post(start, {})).status, 404);
    assert.equal((await other.request('GET', status)).status, 404);
    const results = await Promise.all([buyer.post(start, {}), buyer.post(start, {})]);
    assert.deepEqual(results.map(r => r.status), [200,200]);
    assert.equal(results[0].body.url, results[1].body.url);
    assert.equal(sessions.size, 1);
    const first = [...sessions.values()][0];
    assert.equal(first.amount_total, 2499);
    assert.equal((await deliver({ ...first, payment_status: 'unpaid' }, 'checkout.session.completed')).status, 200);
    assert.equal(await read(), 'new');
    first.status = 'expired';
    assert.equal((await buyer.post(start, {})).status, 409);
    assert.equal((await buyer.post(start, {})).status, 200);
    assert.equal(sessions.size, 2);
    assert.equal((await deliver({ ...first, payment_status: 'unpaid' }, 'checkout.session.expired')).status, 200);
    const paid = { ...[...sessions.values()][1], status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + randomUUID() };
    const eventId = 'evt_' + randomUUID();
    for (const wrong of [{ amount_total: 1 }, { currency: 'eur' }, { client_reference_id: '0' }, { id: 'cs_test_other' }]) {
      assert.equal((await deliver({ ...paid, ...wrong }, 'checkout.session.completed', eventId)).status, 400);
    }
    assert.equal(await read(), 'new');
    // Simulate delivery reaching the API before Stripe's session-creation response was saved.
    await db.execute('UPDATE payments SET stripe_checkout_session_id=NULL WHERE idempotency_key=?', [paid.metadata.attempt]);
    const repeats = await Promise.all([deliver(paid, 'checkout.session.completed', eventId), deliver(paid, 'checkout.session.completed', eventId)]);
    assert.deepEqual(repeats.map(r => r.status), [200,200]);
    assert.equal((await deliver(paid, 'checkout.session.completed')).status, 200);
    assert.equal(await read(), 'paid');
    assert.equal((await buyer.post(start, {})).status, 409);
    const [[saved]] = await db.execute('SELECT status, stripe_payment_intent_id AS intent FROM payments WHERE stripe_checkout_session_id=?',[paid.id]);
    assert.deepEqual([saved.status,saved.intent], ['succeeded',paid.payment_intent]);
    const [[seen]] = await db.execute('SELECT COUNT(*) AS n FROM payment_events WHERE stripe_event_id=?',[eventId]);
    assert.equal(seen.n, 1);
  } finally {
    try {
      if (orderId) {
        await db.execute('DELETE e FROM payment_events e JOIN payments p ON p.id=e.payment_id WHERE p.order_id=?', [orderId]);
        await db.execute('DELETE FROM payments WHERE order_id=?', [orderId]);
        await db.execute('DELETE FROM orders WHERE id=?', [orderId]);
      }
      await db.execute('DELETE FROM users WHERE email IN (?,?)', [email,otherEmail]);
    } finally { await db.end(); }
  }
});
