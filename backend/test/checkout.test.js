import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { checkoutRequest } from '../src/checkout/routes.js';
import { orderNumberFor } from '../src/checkout/store.js';
import { assertPayableTotal } from '../src/money.js';
import { productInput, categoryInput, orderListQuery } from '../src/admin/validation.js';
import { allowedTransitions } from '../src/orders/store.js';
import { detectImageType } from '../src/uploads.js';
import { client, memoryStores } from './helpers.js';

const key = '7d9f1c2e-3a4b-4c5d-8e6f-0a1b2c3d4e5f';

test('checkout accepts only IDs and a checkout key; prices and totals come from the server', () => {
  assert.deepEqual(checkoutRequest({ addressId: 1, shippingMethodId: 2, checkoutKey: key }), { addressId: 1, shippingMethodId: 2, checkoutKey: key });
  for (const body of [{ addressId: 1, shippingMethodId: 2 }, { addressId: '1', shippingMethodId: 2, checkoutKey: key },
    { addressId: 1, shippingMethodId: 0, checkoutKey: key }, { addressId: 1, shippingMethodId: 2, checkoutKey: key, total: '1.00' },
    { addressId: 1, shippingMethodId: 2, checkoutKey: 'abc' }, null, []]) {
    assert.throws(() => checkoutRequest(body), { status: 400 }, JSON.stringify(body));
  }
});

test('a checkout key maps to one stable order number per customer', () => {
  assert.equal(orderNumberFor(1, key), orderNumberFor(1, key.toUpperCase()));
  assert.notEqual(orderNumberFor(1, key), orderNumberFor(2, key));
  assert.match(orderNumberFor(1, key), /^BT-[0-9A-F]{16}$/);
});

test('checkout accepts a server cart version and rejects malformed versions', () => {
  const request = { addressId: 1, shippingMethodId: 1, checkoutKey: key };
  const version = 'a'.repeat(64);
  assert.equal(checkoutRequest({ ...request, cartVersion: version }).cartVersion, version);
  for (const cartVersion of [null, 1, [version], '', version.slice(1), 'x'.repeat(64)]) {
    assert.throws(() => checkoutRequest({ ...request, cartVersion }), { status: 400 });
  }
});

test('payable RON totals must fit the payment range in whole bani', () => {
  for (const value of ['0.01', '12.99', '999999.99']) assert.doesNotThrow(() => assertPayableTotal(value));
  for (const value of ['0.00', '-0.01', '1.001', '1000000.00', '999999999999.99']) {
    assert.throws(() => assertPayableTotal(value), { status: 409 });
  }
});

test('guests cannot check out or read order history; shipping methods are public', async () => {
  const stores = memoryStores();
  stores.checkout = { listShippingMethods: async () => [{ id: 1, name: 'Standard', cost: '12' }] };
  const guest = client(createApp({ stores }));
  const methods = await guest.request('GET', '/shipping-methods');
  assert.deepEqual(methods.body, { shippingMethods: [{ id: 1, name: 'Standard', cost: '12.00', currency: 'RON' }] });
  await guest.csrf();
  assert.equal((await guest.post('/checkout', { addressId: 1, shippingMethodId: 1, checkoutKey: key })).status, 401);
  assert.equal((await guest.request('GET', '/orders')).status, 401);
  assert.equal((await guest.request('GET', '/orders/1')).status, 401);
});

test('admin product and category input is validated before any database work', () => {
  const product = { categoryId: 1, name: 'Mouse', description: 'Wireless', price: '99.90', stockQuantity: 4 };
  assert.deepEqual(productInput(product, true), product);
  assert.deepEqual(productInput({ price: ' 5 ' }, false), { price: '5' });
  for (const change of [{}, { price: 5 }, { price: '1e3' }, { price: '123456789.00' }, { stockQuantity: -1 },
    { stockQuantity: '3' }, { isActive: 'yes' }, { name: '' }, { id: 2 }]) {
    assert.throws(() => productInput(change, false), { status: 400 }, JSON.stringify(change));
  }
  assert.throws(() => productInput({ name: 'Only a name' }, true), { status: 400 });
  assert.deepEqual(categoryInput({ isActive: false }, false), { isActive: false });
  assert.throws(() => categoryInput({ isActive: false }, true), { status: 400 });
  assert.deepEqual(orderListQuery({ status: 'paid', page: '2' }), { status: 'paid', page: 2 });
  assert.throws(() => orderListQuery({ status: 'lost' }), { status: 400 });
});

test('status transitions follow Paid → Shipped → Delivered; new orders wait for open payments', () => {
  assert.deepEqual(allowedTransitions({ status: 'new' }, false), ['cancelled']);
  assert.deepEqual(allowedTransitions({ status: 'new' }, true), []);
  assert.deepEqual(allowedTransitions({ status: 'paid' }, false), ['shipped', 'cancelled']);
  assert.deepEqual(allowedTransitions({ status: 'shipped' }, false), ['delivered']);
  assert.deepEqual(allowedTransitions({ status: 'delivered' }, false), []);
  assert.deepEqual(allowedTransitions({ status: 'cancelled' }, false), []);
});

test('uploaded images are identified by their bytes, not their names', () => {
  const pad = Buffer.alloc(16);
  assert.equal(detectImageType(Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pad])), 'png');
  assert.equal(detectImageType(Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), pad])), 'jpg');
  assert.equal(detectImageType(Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), pad])), 'webp');
  assert.equal(detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(detectImageType(Buffer.from('GIF89a........')), null);
});
