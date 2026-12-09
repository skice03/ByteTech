import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { createApp } from '../src/app.js';
import { sandboxStripe, openSession } from '../src/payments/stripe.js';
import { client, memoryStores } from './helpers.js';

const secret = 'whsec_' + randomUUID();
const gateway = sandboxStripe('sk_test_fixture', secret);
const event = { type: 'checkout.session.completed', livemode: false, data: { object: { metadata: { application: 'bytetech', attempt: 'a' } } } };
function callback(app, body, signature) {
  return client(app).request('POST', '/webhooks/stripe', undefined, {
    rawBody: body, headers: { origin: '', 'stripe-signature': signature }
  });
}
function sign(payload, timestamp) {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp });
}
test('only test keys enable hosted payments; missing settings leave the rest of the app available', () => {
  assert.throws(() => sandboxStripe('sk_live_fixture', secret));
  assert.equal(sandboxStripe(undefined, undefined), null);
  assert.throws(() => sandboxStripe('sk_test_fixture', 'wrong'));
});
test('webhook verifies the original bytes and signature timestamp before dispatch', async () => {
  const calls = [];
  const app = createApp({ gateway, stores: { payments: { applyEvent: value => calls.push(value) } } });
  const payload = JSON.stringify(event, null, 2);
  assert.equal((await callback(app, payload, 'invalid')).status, 400);
  assert.equal((await callback(app, payload.trim() + ' ', sign(payload))).status, 400);
  assert.equal((await callback(app, payload, sign(payload, Math.floor(Date.now()/1000)-600))).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await callback(app, payload, sign(payload))).status, 200);
  assert.deepEqual(calls, [event]);
});
test('unrelated events are acknowledged and live events rejected', async () => {
  const app = createApp({ gateway, stores: { payments: { applyEvent() { assert.fail(); } } } });
  for (const [body, expected] of [[{ ...event, type: 'customer.created' }, 200],
    [{ ...event, data: { object: {} } }, 200], [{ ...event, livemode: true }, 400]]) {
    const raw = JSON.stringify(body);
    assert.equal((await callback(app, raw, sign(raw))).status, expected);
  }
});
test('hosted Checkout uses the frozen RON total, stable attempt key and server return URL', async () => {
  const attempt = { orderId: 3, orderNumber: 'BT-demo', amount: '12.99', idempotencyKey: 'key-3', createdAt: new Date() };
  const sessions = {
    createSession(params, key) {
      assert.equal(key, attempt.idempotencyKey);
      assert.equal(params.client_reference_id, '3');
      assert.deepEqual(params.metadata, { application: 'bytetech', attempt: key });
      assert.equal(params.line_items[0].price_data.unit_amount, 1299);
      assert.equal(params.line_items[0].price_data.currency, 'ron');
      assert.deepEqual(params.allowed_payment_method_types, ['card']);
      assert.equal(Object.hasOwn(params, 'payment_method_types'), false);
      assert.equal(params.adaptive_pricing.enabled, false);
      assert.equal(params.success_url, 'http://localhost:5173/orders/3/payment?return=success');
      return { id: 'cs_test_fixture' };
    },
    retrieveSession: id => ({ id })
  };
  const created = await openSession(sessions, attempt, 'http://localhost:5173');
  assert.deepEqual(await openSession(sessions, { ...attempt, sessionId: created.id }, 'http://localhost:5173'), created);
  await assert.rejects(openSession(sessions, { ...attempt, createdAt: new Date(0) }, 'http://localhost:5173'), { status: 409 });
});
test('payment start requires an account and CSRF, rejects client amounts, and reports missing keys', async () => {
  const stores = memoryStores();
  const c = client(createApp({ stores }));
  const url = '/orders/1/payment-session';
  assert.equal((await c.post(url, {})).status, 401);
  const email = 'shopper@example.test';
  await c.register(email); await c.login(email);
  assert.equal((await c.request('POST', url, {})).status, 403);
  assert.equal((await c.post(url, { amount: 1 })).status, 400);
  assert.equal((await c.post(url, {})).status, 503);
});
