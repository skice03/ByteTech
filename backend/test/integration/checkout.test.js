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

    await t.test('delivery choice changes the server total; repeated submissions create one order', async () => {
      const key = randomUUID();
      const body = { addressId: buyerAddress, shippingMethodId: express.id, checkoutKey: key };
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
      // Standard delivery gives a different total for the same goods.
      assert.equal((await buyer.post('/cart/items', { productId: productIds[1], quantity: 1 })).status, 201);
      const standardOrder = await checkout(buyer, { ...body, shippingMethodId: standard.id, checkoutKey: randomUUID() });
      assert.equal(standardOrder.status, 201);
      assert.deepEqual([standardOrder.body.order.subtotal, standardOrder.body.order.total], ['20.00', '32.00']);
      assert.equal((await buyer.request('GET', `/orders/${orderId}/payment`)).body.order.total, '241.00');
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
  } finally {
    try {
      const orders = await orderIds();
      if (orders.length) {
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
