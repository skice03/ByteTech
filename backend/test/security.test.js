import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { client, memoryStores } from './helpers.js';

test('the admin namespace requires a current administrator session', async () => {
  const stores = memoryStores();
  const listed = { products: [], pagination: { page: 1, pageSize: 25, totalItems: 0, totalPages: 0 } };
  stores.admin = { catalog: { listProducts: async () => listed } };
  const app = createApp({ stores });
  const account = client(app);
  const session = '/admin/session';
  const email = 'admin-access@example.test';

  assert.equal((await account.request('GET', session)).status, 401);
  assert.equal((await account.request('GET', '/admin/products')).status, 401);
  assert.equal((await account.register(email)).status, 201);
  assert.equal((await account.login(email)).status, 200);
  assert.equal((await account.request('GET', session)).status, 403);
  assert.equal((await account.request('GET', '/admin/products')).status, 403);
  assert.equal((await account.mutate('PATCH', '/admin/orders/1/status', { status: 'cancelled' })).status, 403);

  const user = [...stores.users.values()][0];
  user.role = 'admin';
  const permitted = await account.request('GET', session);
  assert.equal(permitted.status, 200);
  assert.equal(permitted.headers['cache-control'], 'no-store');
  assert.equal(permitted.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(permitted.body, { user: { id: user.id, email, firstName: 'Test', lastName: 'Customer', role: 'admin' } });
  const products = await account.request('GET', '/admin/products');
  assert.equal(products.status, 200);
  assert.deepEqual(products.body, listed);

  user.role = 'customer';
  assert.equal((await account.request('GET', session)).status, 403);
});

test('admin writes require the configured origin and CSRF before validating the payload', async () => {
  const stores = memoryStores();
  const admin = client(createApp({ stores }));
  const email = 'admin-write@example.test';
  assert.equal((await admin.register(email)).status, 201);
  [...stores.users.values()][0].role = 'admin';
  assert.equal((await admin.login(email)).status, 200);
  const path = '/admin/orders/1/status';
  const invalidBody = { status: 'paid' };

  const crossOrigin = await admin.mutate('PATCH', path, invalidBody, { headers: { origin: 'https://other.example.test' } });
  assert.equal(crossOrigin.status, 403);
  assert.match(crossOrigin.body.error, /origin/i);
  const missingCsrf = await admin.request('PATCH', path, invalidBody);
  assert.equal(missingCsrf.status, 403);
  assert.match(missingCsrf.body.error, /CSRF/);
  const invalidStatus = await admin.mutate('PATCH', path, invalidBody);
  assert.equal(invalidStatus.status, 400);
  assert.match(invalidStatus.body.error, /Stripe/);
  const unknownStatus = await admin.mutate('PATCH', path, { status: 'returned' });
  assert.equal(unknownStatus.status, 400);
  assert.match(unknownStatus.body.error, /shipped, delivered or cancelled/);
  const extraField = await admin.mutate('PATCH', path, { status: 'cancelled', role: 'admin' });
  assert.equal(extraField.status, 400);
  assert.equal((await admin.mutate('PATCH', '/admin/orders/0/status', { status: 'cancelled' })).status, 400);

  const notJson = await admin.mutate('PATCH', path, undefined, {
    rawBody: 'status=cancelled', headers: { 'content-type': 'text/plain' }
  });
  assert.equal(notJson.status, 415);
  assert.equal((await admin.request('POST', '/admin/products', { name: 'Example' })).status, 403);
});
