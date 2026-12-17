import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { migrate } from '../../scripts/migrate.js';
import { createApp } from '../../src/app.js';
import { readConfig, testDatabaseName } from '../../src/config.js';
import { createDatabase } from '../../src/database.js';
import { createCheckoutStore } from '../../src/checkout/store.js';
import { paymentStore } from '../../src/payments/store.js';
import { address, client } from '../helpers.js';

const config = readConfig({ ...process.env, DB_DATABASE: testDatabaseName() });
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);

function multipart(fields, file) {
  const boundary = '----bytetech' + randomUUID();
  const parts = Object.entries(fields).map(([name, value]) =>
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  if (file) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${file.name}"\r\n` +
      `Content-Type: ${file.type}\r\n\r\n`), file.bytes, Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { rawBody: Buffer.concat(parts), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

test('A5 checkout, A8 order history and A9 administration with MySQL', async t => {
  await migrate(config.database);
  const db = createDatabase(config.database);
  const uploadDir = await mkdtemp(path.join(tmpdir(), 'bytetech-uploads-'));
  const app = createApp({ db, attemptLimit: 100, uploadDir });
  const run = randomUUID();
  const emails = ['buyer', 'other', 'admin'].map(name => `${name}-${run}@example.test`);
  const buyer = client(app), other = client(app), admin = client(app), guest = client(app);
  const productIds = [], categoryIds = [];
  let buyerAddress, otherAddress, standard, express, orderId;
  const checkout = (account, body) => account.post('/checkout', body);
  const onHand = async id => (await db.execute('SELECT stock_quantity FROM products WHERE id = ?', [id]))[0][0].stock_quantity;
  const available = async id => (await guest.request('GET', `/products/${id}`)).body.product.stockQuantity;
  async function orderIds() {
    const [rows] = await db.query('SELECT id FROM orders WHERE user_id IN (SELECT id FROM users WHERE email IN (?))', [emails]);
    return rows.map(row => row.id);
  }
  try {
    for (const [index, account] of [buyer, other, admin].entries()) {
      assert.equal((await account.register(emails[index])).status, 201);
    }
    await db.execute("UPDATE users SET role = 'admin' WHERE email = ?", [emails[2]]);
    for (const [index, account] of [buyer, other, admin].entries()) {
      assert.equal((await account.login(emails[index])).status, 200);
    }
    buyerAddress = (await buyer.post('/addresses', { ...address, addressLine: `Checkout ${run}` })).body.address.id;
    otherAddress = (await other.post('/addresses', { ...address, addressLine: `Other ${run}` })).body.address.id;

    await t.test('administrators create a category and products; customers and guests cannot', async () => {
      const name = `Checkout ${run}`;
      assert.equal((await guest.request('GET', '/admin/categories')).status, 401);
      assert.equal((await buyer.request('GET', '/admin/categories')).status, 403);
      assert.equal((await buyer.post('/admin/categories', { name })).status, 403);
      const created = await admin.post('/admin/categories', { name });
      assert.equal(created.status, 201);
      categoryIds.push(created.body.category.id);
      assert.equal((await admin.post('/admin/categories', { name })).status, 409);
      assert.equal((await admin.post('/admin/categories', { name: ' ' })).status, 400);
      const product = { categoryId: categoryIds[0], name: `Keyboard ${run}`, description: 'Checkout fixture', price: '100.50', stockQuantity: 3 };
      for (const invalid of [{ price: '-1' }, { price: 12 }, { price: '1.234' }, { stockQuantity: -1 }, { stockQuantity: 1.5 },
        { categoryId: 999999999 }, { name: '' }, { role: 'admin' }]) {
        assert.equal((await admin.post('/admin/products', { ...product, ...invalid })).status, 400, JSON.stringify(invalid));
      }
      for (const item of [product, { ...product, name: `Mouse ${run}`, price: '20.00', stockQuantity: 5 }]) {
        const response = await admin.post('/admin/products', item);
        assert.equal(response.status, 201);
        assert.equal(response.body.product.price, item.price);
        assert.equal(response.body.product.isActive, true);
        productIds.push(response.body.product.id);
      }
      const listed = await admin.request('GET', `/admin/products?categoryId=${categoryIds[0]}`);
      assert.deepEqual(listed.body.products.map(item => item.id), productIds);
      assert.equal((await admin.request('GET', '/admin/products?sort=name')).status, 400);
    });

    await t.test('B1 filters combine with name search and sort by numeric price or creation date', async () => {
      const url = `/products/search?q=${run}&categoryId=${categoryIds[0]}&availability=in-stock`;
      const ids = async suffix => (await guest.request('GET', url + suffix)).body.products.map(p => p.id);
      assert.deepEqual(await ids('&minPrice=20&maxPrice=20.00'), [productIds[1]]);
      assert.deepEqual(await ids('&minPrice=20.01&maxPrice=100.50'), [productIds[0]]);
      assert.deepEqual(await ids('&maxPrice=19.99'), []);
      assert.deepEqual(await ids('&sort=price-asc'), [...productIds].reverse());
      assert.deepEqual(await ids('&sort=price-desc'), productIds);
      // Make the lower ID newer so sorting by ID alone would fail.
      await db.execute("UPDATE products SET created_at='2020-01-01' WHERE id=?", [productIds[1]]);
      assert.deepEqual(await ids('&sort=newest'), productIds);
      assert.deepEqual(await ids('&sort=oldest'), [...productIds].reverse());
    });

    await t.test('shipping methods are public and checkout rejects invalid requests without creating orders', async () => {
      const methods = (await guest.request('GET', '/shipping-methods')).body.shippingMethods;
      standard = methods.find(method => method.name === 'Standard');
      express = methods.find(method => method.name === 'Express');
      assert.deepEqual([standard.cost, express.cost], ['12.00', '20.00']);
      const body = { addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() };
      assert.equal((await guest.request('POST', '/checkout', body)).status, 401);
      await guest.csrf();
      assert.equal((await checkout(guest, body)).status, 401);
      assert.equal((await buyer.request('POST', '/checkout', body)).status, 403); // Signed in, but no CSRF token.
      assert.equal((await checkout(buyer, body)).status, 409); // Empty cart.
      assert.equal((await buyer.post('/cart/items', { productId: productIds[0], quantity: 2 })).status, 201);
      assert.equal((await buyer.post('/cart/items', { productId: productIds[1], quantity: 1 })).status, 201);
      assert.equal((await checkout(buyer, { ...body, addressId: otherAddress })).status, 404);
      assert.equal((await checkout(buyer, { ...body, checkoutKey: 'not-a-uuid' })).status, 400);
      assert.equal((await checkout(buyer, { ...body, total: '0.01' })).status, 400);
      await db.execute('UPDATE shipping_methods SET is_active = FALSE WHERE id = ?', [express.id]);
      try {
        assert.equal((await checkout(buyer, { ...body, shippingMethodId: express.id })).status, 409);
        assert.ok(!(await guest.request('GET', '/shipping-methods')).body.shippingMethods.some(method => method.id === express.id));
      } finally {
        await db.execute('UPDATE shipping_methods SET is_active = TRUE WHERE id = ?', [express.id]);
      }
      // An inactive product, then a quantity above the stock on hand, are both refused.
      assert.equal((await admin.mutate('PATCH', `/admin/products/${productIds[0]}`, { isActive: false })).status, 200);
      assert.equal((await checkout(buyer, body)).status, 409);
      assert.equal((await admin.mutate('PATCH', `/admin/products/${productIds[0]}`, { isActive: true, stockQuantity: 1 })).status, 200);
      const excessive = await checkout(buyer, body);
      assert.equal(excessive.status, 409);
      assert.match(excessive.body.error, /Only 1/);
      assert.equal((await admin.mutate('PATCH', `/admin/products/${productIds[0]}`, { stockQuantity: 3 })).status, 200);
      assert.deepEqual(await orderIds(), []);
      const cart = (await buyer.request('GET', '/cart')).body.cart;
      assert.deepEqual(cart.items.map(item => item.quantity), [2, 1]); // Preserved after every failure.
    });

    await t.test('hiding a category blocks sales and keeps the saved cart usable after restoration', async () => {
      const path = '/admin/categories/' + categoryIds[0];
      const body = { addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() };
      const before = (await buyer.request('GET', '/cart')).body.cart;
      assert.equal((await admin.mutate('DELETE', path)).status, 200);
      try {
        const hidden = (await buyer.request('GET', '/cart')).body.cart;
        assert.ok(hidden.items.every(item => !item.isAvailable));
        assert.equal((await buyer.post('/cart/items', { productId: productIds[0], quantity: 1 })).status, 409);
        assert.equal((await checkout(buyer, body)).status, 409);
        assert.deepEqual(await orderIds(), []);
        const search = await guest.request('GET', '/products/search?q=' + run);
        assert.deepEqual(search.body.products, []);
      } finally {
        await admin.mutate('PATCH', path, { isActive: true });
      }
      assert.deepEqual((await buyer.request('GET', '/cart')).body.cart, before);
    });

    await t.test('checkout rejects a changed recipient or shipping quote before reserving stock', async () => {
      const deliveryReview = { recipientName: address.recipientName, phone: address.phone, methodName: standard.name, cost: standard.cost };
      const request = { addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() };
      assert.equal((await checkout(buyer, { ...request, deliveryReview: {} })).status, 400);
      for (const change of [{ recipientName: 'Previous name' }, { phone: '0700000000' }, { cost: '1.00' }, { methodName: 'Old' }]) {
        const response = await checkout(buyer, { ...request, deliveryReview: { ...deliveryReview, ...change } });
        assert.equal(response.status, 409);
        assert.match(response.body.error, /Delivery details changed/);
      }
      assert.deepEqual(await orderIds(), []);
      assert.equal((await buyer.request('GET', '/cart')).body.cart.items.length, 2);
    });

    await t.test('a changed quantity or price requires another review and preserves the cart', async () => {
      const { cartVersion } = (await buyer.request('GET', '/cart')).body;
      assert.match(cartVersion, /^[a-f0-9]{64}$/);
      const request = { cartVersion, addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() };
      const cartPath = '/cart/items/' + productIds[0];
      const productPath = '/admin/products/' + productIds[0];
      await buyer.mutate('PATCH', cartPath, { quantity: 1 });
      assert.equal((await checkout(buyer, request)).status, 409);
      await buyer.mutate('PATCH', cartPath, { quantity: 2 });
      await admin.mutate('PATCH', productPath, { price: '100.51' });
      assert.equal((await checkout(buyer, request)).status, 409);
      assert.deepEqual(await orderIds(), []);
      assert.equal((await buyer.request('GET', '/cart')).body.cart.total, '221.02');
      await admin.mutate('PATCH', productPath, { price: '100.50' });
    });

    await t.test('delivery choice changes the server total; repeated submissions create one order', async () => {
      const key = randomUUID();
      const { cartVersion } = (await buyer.request('GET', '/cart')).body;
      const body = { addressId: buyerAddress, shippingMethodId: express.id, checkoutKey: key, cartVersion,
        deliveryReview: { recipientName: address.recipientName, phone: address.phone, methodName: express.name, cost: express.cost } };
      const results = await Promise.all([checkout(buyer, body), checkout(buyer, body), checkout(buyer, body)]);
      assert.deepEqual(results.map(result => result.status).sort(), [200, 200, 201]);
      const ids = new Set(results.map(result => result.body.order.id));
      assert.equal(ids.size, 1);
      orderId = [...ids][0];
      const order = results[0].body.order;
      assert.deepEqual([order.subtotal, order.shippingCost, order.total, order.status], ['221.00', '20.00', '241.00', 'new']);
      assert.match(order.orderNumber, /^BT-[0-9A-F]{16}$/);
      assert.deepEqual(await orderIds(), [orderId]);
      assert.equal((await checkout(buyer, body)).body.order.id, orderId); // A later retry still finds it.
      assert.equal((await buyer.request('GET', '/cart')).body.cart.items.length, 0);
      assert.equal(await onHand(productIds[0]), 3); // Reserved, not deducted.
      assert.equal(await available(productIds[0]), 1);
      const [[hold]] = await db.execute(`SELECT COUNT(*) AS n FROM stock_reservations hold JOIN order_items item USING (order_item_id)
        WHERE item.order_id = ? AND hold.status = 'reserved'`, [orderId]);
      assert.equal(hold.n, 2);
      // This is a new cart. The previous checkout's version cannot approve it.
      assert.equal((await buyer.post('/cart/items', { productId: productIds[1], quantity: 1 })).status, 201);
      const next = { ...body, shippingMethodId: standard.id, checkoutKey: randomUUID(),
        deliveryReview: { ...body.deliveryReview, methodName: standard.name, cost: standard.cost } };
      assert.equal((await checkout(buyer, next)).status, 409);
      next.cartVersion = (await buyer.request('GET', '/cart')).body.cartVersion;
      const standardOrder = await checkout(buyer, next);
      assert.equal(standardOrder.status, 201);
      assert.deepEqual([standardOrder.body.order.subtotal, standardOrder.body.order.total], ['20.00', '32.00']);
      assert.equal((await buyer.request('GET', `/orders/${orderId}/payment`)).body.order.total, '241.00');
    });

    await t.test('delivery is included in the payment limit before any order or hold is written', async () => {
      const created = await admin.post('/admin/products', { categoryId: categoryIds[0], name: 'Large order ' + run,
        description: 'Payment boundary', price: '999988.00', stockQuantity: 2 });
      const productId = created.body.product.id;
      productIds.push(productId);
      const request = { addressId: otherAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() };
      const previous = await orderIds();
      await other.post('/cart/items', { productId, quantity: 1 });
      const rejected = await checkout(other, request);
      assert.equal(rejected.status, 409);
      assert.match(rejected.body.error, /999999\.99/);
      assert.deepEqual(await orderIds(), previous);
      assert.equal(await available(productId), 2);
      assert.equal((await other.request('GET', '/cart')).body.cart.total, '999988.00');
      // The product alone fits DECIMAL(10,2), but the total with delivery would overflow.
      await admin.mutate('PATCH', '/admin/products/' + productId, { price: '99999999.99' });
      assert.equal((await checkout(other, request)).status, 409);
      assert.deepEqual(await orderIds(), previous);
      await admin.mutate('PATCH', '/admin/products/' + productId, { price: '999987.99' });
      const accepted = await checkout(other, request);
      assert.equal(accepted.status, 201);
      assert.equal(accepted.body.order.total, '999999.99');
      assert.equal(await available(productId), 1);
      const { userId } = (await other.csrf()).body;
      const attempt = await paymentStore(db).prepare(userId, accepted.body.order.id);
      assert.equal(attempt.amount, '999999.99');
    });

    await t.test('a second connection adding a different product during checkout keeps that item in the cart', async t => {
      const { userId } = (await other.csrf()).body;
      const [ordered, added] = productIds;
      await other.post('/cart/items', { productId: ordered, quantity: 1 });
      const { cartVersion } = (await other.request('GET', '/cart')).body;
      // Pause after the cart has been locked so the second request always lands during checkout.
      const connection = await db.getConnection();
      const execute = connection.execute.bind(connection);
      t.mock.method(connection, 'execute', async (sql, params) => {
        if (sql.startsWith('INSERT INTO orders ')) {
          assert.equal((await other.post('/cart/items', { productId: added, quantity: 1 })).status, 201);
        }
        return execute(sql, params);
      });
      const store = createCheckoutStore({ getConnection: async () => connection });
      const request = { addressId: otherAddress, shippingMethodId: standard.id, checkoutKey: randomUUID(), cartVersion };
      const { order } = await store.placeOrder(userId, request);
      const detail = (await other.request('GET', '/orders/' + order.id)).body.order;
      assert.deepEqual(detail.items.map(item => item.productId), [ordered]);
      assert.equal((await checkout(other, request)).body.order.id, order.id);
      const remaining = (await other.request('GET', '/cart')).body.cart.items;
      assert.deepEqual(remaining.map(item => item.productId), [added]);
      await other.mutate('DELETE', '/cart/items/' + added);
      assert.equal((await admin.mutate('PATCH', '/admin/orders/' + order.id + '/status', { status: 'cancelled' })).status, 200);
    });

    await t.test('the last unit goes to one of two customers checking out at the same time', async () => {
      const lastUnit = productIds[1];
      await admin.mutate('PATCH', `/admin/products/${lastUnit}`, { stockQuantity: 3 }); // 2 reserved above, 1 left.
      assert.equal(await available(lastUnit), 1);
      assert.equal((await other.post('/addresses', { ...address, addressLine: `Race ${run}` })).status, 201);
      assert.equal((await other.post('/cart/items', { productId: lastUnit, quantity: 1 })).status, 201);
      assert.equal((await buyer.post('/cart/items', { productId: lastUnit, quantity: 1 })).status, 201);
      const results = await Promise.all([
        checkout(buyer, { addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() }),
        checkout(other, { addressId: otherAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() })
      ]);
      assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
      assert.equal(await available(lastUnit), 0);
      const filtered = await guest.request('GET', `/products?categoryId=${categoryIds[0]}&availability=out-of-stock`);
      assert.ok(filtered.body.products.some(p => p.id === lastUnit), 'B1 must count active holds');
      const loser = results[0].status === 409 ? buyer : other;
      assert.equal((await loser.request('GET', '/cart')).body.cart.items.length, 1);
    });

    await t.test('customers see only their own order history, read from the order snapshot', async () => {
      assert.equal((await guest.request('GET', '/orders')).status, 401);
      assert.equal((await guest.request('GET', `/orders/${orderId}`)).status, 401);
      const list = await buyer.request('GET', '/orders');
      assert.equal(list.status, 200);
      assert.ok(list.body.orders.length >= 2);
      assert.ok(list.body.orders.every((order, index, all) => index === 0 || all[index - 1].createdAt >= order.createdAt));
      assert.equal((await other.request('GET', `/orders/${orderId}`)).status, 404);
      assert.ok(!(await other.request('GET', '/orders')).body.orders.some(order => order.id === orderId));
      assert.equal((await buyer.request('GET', '/orders/999999999')).status, 404);
      assert.equal((await buyer.request('GET', '/orders/abc')).status, 400);
      // A later catalog edit must not rewrite what was bought.
      await admin.mutate('PATCH', `/admin/products/${productIds[0]}`, { name: `Renamed ${run}`, price: '999.99' });
      const detail = (await buyer.request('GET', `/orders/${orderId}`)).body.order;
      assert.deepEqual(detail.items.map(item => [item.productName, item.unitPrice, item.quantity, item.lineTotal]),
        [[`Keyboard ${run}`, '100.50', 2, '201.00'], [`Mouse ${run}`, '20.00', 1, '20.00']]);
      assert.equal(detail.shippingMethodName, 'Express');
      assert.equal(detail.delivery.addressLine, `Checkout ${run}`);
      assert.equal(detail.itemCount, 3);
      assert.ok(!Number.isNaN(Date.parse(detail.createdAt)));
      assert.equal((await buyer.post('/auth/logout', {})).status, 204);
      assert.equal((await buyer.request('GET', '/orders')).status, 401);
      assert.equal((await buyer.login(emails[0])).status, 200);
    });

    await t.test('admin stock edits keep reserved units; only the webhook can mark an order paid', async () => {
      const edit = await admin.mutate('PATCH', `/admin/products/${productIds[0]}`, { stockQuantity: 1 });
      assert.equal(edit.status, 409);
      assert.match(edit.body.error, /2 units are reserved/);
      const product = (await admin.request('GET', `/admin/products/${productIds[0]}`)).body.product;
      assert.deepEqual([product.stockQuantity, product.reservedQuantity, product.availableQuantity], [3, 2, 1]);
      const status = (id, value, account = admin) => account.mutate('PATCH', `/admin/orders/${id}/status`, { status: value });
      assert.equal((await status(orderId, 'shipped', buyer)).status, 403);
      assert.equal((await status(orderId, 'paid')).status, 400);
      assert.equal((await status(orderId, 'shipped')).status, 409); // Not paid yet.
      const listed = await admin.request('GET', '/admin/orders?status=new');
      assert.ok(listed.body.orders.some(order => order.id === orderId && order.customer.email === emails[0]));
      assert.equal((await admin.request('GET', '/admin/orders?status=lost')).status, 400);
      let detail = (await admin.request('GET', `/admin/orders/${orderId}`)).body.order;
      assert.deepEqual(detail.allowedTransitions, ['cancelled']);
      // Simulate the verified webhook's outcome, then walk the fulfilment steps.
      await db.execute(`UPDATE stock_reservations hold JOIN order_items item USING (order_item_id)
        SET hold.status = 'consumed' WHERE item.order_id = ?`, [orderId]);
      await db.execute(`UPDATE products p JOIN order_item_products line ON line.product_id = p.id
        JOIN order_items item USING (order_item_id) SET p.stock_quantity = p.stock_quantity - line.quantity WHERE item.order_id = ?`, [orderId]);
      await db.execute("UPDATE orders SET status = 'paid', stock_deducted_at = UTC_TIMESTAMP() WHERE id = ?", [orderId]);
      detail = (await admin.request('GET', `/admin/orders/${orderId}`)).body.order;
      assert.deepEqual(detail.allowedTransitions, ['shipped', 'cancelled']);
      assert.equal((await status(orderId, 'delivered')).status, 409);
      const shipped = await Promise.all([status(orderId, 'shipped'), status(orderId, 'shipped')]);
      assert.deepEqual(shipped.map(result => result.status), [200, 200]);
      assert.equal((await status(orderId, 'cancelled')).status, 409);
      assert.equal((await status(orderId, 'delivered')).status, 200);
      assert.equal((await buyer.request('GET', `/orders/${orderId}`)).body.order.status, 'delivered');
      assert.deepEqual((await admin.request('GET', `/admin/orders/${orderId}`)).body.order.allowedTransitions, []);
    });

    await t.test('admin category detail and soft deletes check roles, CSRF, IDs and missing rows', async () => {
      for (const [method, resource, id] of [
        ['GET', 'categories', categoryIds[0]], ['DELETE', 'categories', categoryIds[0]], ['DELETE', 'products', productIds[0]]
      ]) {
        const base = '/admin/' + resource + '/';
        assert.equal((await guest.request(method, base + id)).status, 401);
        assert.equal((await buyer.mutate(method, base + id)).status, 403);
        if (method === 'DELETE') {
          assert.equal((await admin.request(method, base + id)).status, 403);
          assert.equal((await admin.mutate(method, base + id, undefined, { headers: { origin: 'https://other.example.test' } })).status, 403);
        }
        assert.equal((await admin.mutate(method, base + '0')).status, 400);
        assert.equal((await admin.mutate(method, base + '4294967296')).status, 400);
        assert.equal((await admin.mutate(method, base + '4294967295')).status, 404);
      }
    });

    await t.test('soft deletion is repeatable, reversible and preserves order history and individual visibility', async () => {
      const categoryPath = '/categories/' + categoryIds[0];
      const productPath = '/products/' + productIds[0];
      const siblingPath = '/products/' + productIds[1];
      const before = (await buyer.request('GET', '/orders/' + orderId)).body.order;
      const detail = (await admin.request('GET', '/admin' + categoryPath)).body.category;
      assert.deepEqual(detail, { id: categoryIds[0], name: 'Checkout ' + run, productCount: productIds.length, isActive: true });
      for (const path of [productPath, categoryPath]) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const result = await admin.mutate('DELETE', '/admin' + path);
          assert.equal(result.status, 200);
          assert.equal((result.body.category ?? result.body.product).isActive, false);
          assert.equal((await guest.request('GET', path)).status, 404);
        }
      }
      assert.equal((await guest.request('GET', siblingPath)).status, 404);
      assert.equal((await admin.request('GET', '/admin' + categoryPath)).body.category.isActive, false);
      assert.equal((await admin.request('GET', '/admin' + siblingPath)).body.product.isActive, true);
      assert.deepEqual((await buyer.request('GET', '/orders/' + orderId)).body.order, before);
      await admin.mutate('PATCH', '/admin' + categoryPath, { isActive: true });
      assert.equal((await guest.request('GET', siblingPath)).status, 200);
      assert.equal((await guest.request('GET', productPath)).status, 404);
      await admin.mutate('PATCH', '/admin' + productPath, { isActive: true });
      assert.equal((await guest.request('GET', productPath)).status, 200);
    });

    await t.test('removing a saved address blocks stale checkout but preserves the delivered order', async () => {
      const before = (await buyer.request('GET', '/orders/' + orderId)).body.order;
      assert.equal((await other.mutate('DELETE', '/addresses/' + buyerAddress)).status, 404);
      assert.equal((await buyer.mutate('DELETE', '/addresses/' + buyerAddress)).status, 204);
      const stale = await checkout(buyer, { addressId: buyerAddress, shippingMethodId: standard.id, checkoutKey: randomUUID() });
      assert.equal(stale.status, 404);
      assert.deepEqual((await buyer.request('GET', '/orders/' + orderId)).body.order, before);
    });

    await t.test('image uploads check the administrator, file contents and size', async () => {
      const url = `/admin/products/${productIds[1]}/images`;
      const upload = (account, fields, file) => account.mutate('POST', url, undefined, multipart(fields, file));
      const image = { name: 'photo.png', type: 'image/png', bytes: png };
      assert.equal((await upload(buyer, {}, image)).status, 403);
      assert.equal((await upload(admin, {}, { ...image, name: 'photo.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg onload="alert(1)"/>') })).status, 415);
      assert.equal((await upload(admin, {}, { ...image, bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 1) })).status, 413);
      assert.equal((await upload(admin, {})).status, 400);
      assert.equal((await admin.mutate('POST', url, { image: 'x' })).status, 415);
      const added = await upload(admin, { altText: 'Mouse photo' }, image);
      assert.equal(added.status, 201);
      const saved = added.body.product.images.at(-1);
      assert.equal(saved.altText, 'Mouse photo');
      assert.match(saved.url, /^\/uploads\/products\/[0-9a-f-]{36}\.png$/);
      assert.deepEqual(await readdir(path.join(uploadDir, 'products')), [saved.url.split('/').pop()]);
      const primary = await admin.post(`${url}/${saved.id}/primary`, {});
      assert.equal(primary.body.product.images[0].id, saved.id);
      assert.equal((await guest.request('GET', `/products/${productIds[1]}`)).body.product.images[0].url, saved.url);
      const removed = await admin.mutate('DELETE', `${url}/${saved.id}`);
      assert.equal(removed.status, 200);
      assert.deepEqual(await readdir(path.join(uploadDir, 'products')), []);
    });

    await t.test('permanent deletion protects order history and nonempty categories', async () => {
      const before = (await buyer.request('GET', '/orders/' + orderId)).body.order;
      for (const path of ['/admin/products/' + productIds[0], '/admin/categories/' + categoryIds[0]]) {
        const url = path + '?permanent=true';
        assert.equal((await guest.request('DELETE', url)).status, 401);
        assert.equal((await buyer.mutate('DELETE', url)).status, 403);
        assert.equal((await admin.request('DELETE', url)).status, 403);
        assert.equal((await admin.mutate('DELETE', path + '?permanent=typo')).status, 400);
        assert.equal((await admin.mutate('DELETE', url)).status, 409);
        assert.equal((await admin.request('GET', path)).status, 200);
      }
      assert.deepEqual((await buyer.request('GET', '/orders/' + orderId)).body.order, before);
    });

    await t.test('permanent deletion removes uploaded files, cart entries and empty categories', async () => {
      const categoryId = (await admin.post('/admin/categories', { name: 'Delete ' + run })).body.category.id;
      categoryIds.push(categoryId);
      const { id } = (await admin.post('/admin/products', {
        categoryId, name: run, description: 'Disposable', price: '12.00', stockQuantity: 3
      })).body.product;
      productIds.push(id);
      const product = '/admin/products/' + id, category = '/admin/categories/' + categoryId;
      const image = multipart({}, { name: 'test.png', type: 'image/png', bytes: png });
      assert.equal((await admin.mutate('POST', product + '/images', undefined, image)).status, 201);
      assert.equal((await buyer.post('/cart/items', { productId: id, quantity: 1 })).status, 201);
      assert.equal((await admin.mutate('DELETE', product)).status, 200);
      assert.equal((await admin.mutate('DELETE', category + '?permanent=true')).status, 409);
      for (const path of [product, category]) {
        assert.equal((await admin.mutate('DELETE', path + '?permanent=true')).status, 204);
        assert.equal((await admin.request('GET', path)).status, 404);
        assert.equal((await admin.mutate('DELETE', path + '?permanent=true')).status, 404);
      }
      assert.deepEqual(await readdir(path.join(uploadDir, 'products')), []);
      assert.deepEqual((await db.execute('SELECT * FROM cart_items WHERE product_id=?', [id]))[0], []);
    });
  } finally {
    try {
      const orders = await orderIds();
      if (orders.length) {
        await db.query('DELETE FROM payments WHERE order_id IN (?)', [orders]);
        await db.query('DELETE r FROM stock_reservations r JOIN order_items item USING(order_item_id) WHERE item.order_id IN (?)', [orders]);
        await db.query('DELETE line FROM order_item_products line JOIN order_items item USING(order_item_id) WHERE item.order_id IN (?)', [orders]);
        await db.query('DELETE FROM order_items WHERE order_id IN (?)', [orders]);
        await db.query('DELETE FROM orders WHERE id IN (?)', [orders]);
      }
      await db.query('DELETE FROM users WHERE email IN (?)', [emails]);
      if (productIds.length) await db.query('DELETE FROM products WHERE id IN (?)', [productIds]);
      if (categoryIds.length) await db.query('DELETE FROM categories WHERE id IN (?)', [categoryIds]);
      await db.query('DELETE FROM user_addresses WHERE address_line IN (?)', [[`Checkout ${run}`, `Other ${run}`, `Race ${run}`]]);
    } finally {
      await db.end();
      await rm(uploadDir, { recursive: true, force: true });
    }
  }
});
