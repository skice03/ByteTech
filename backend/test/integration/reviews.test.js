import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { migrate } from '../../scripts/migrate.js';
import { createApp } from '../../src/app.js';
import { readConfig, testDatabaseName } from '../../src/config.js';
import { createDatabase } from '../../src/database.js';
import { client } from '../helpers.js';

test('B3 verified reviews and moderation with MySQL', async t => {
  const config = readConfig({ ...process.env, DB_DATABASE: testDatabaseName() });
  await migrate(config.database);
  const db = createDatabase(config.database);
  const app = createApp({ db });
  const guest = client(app), buyer = client(app), other = client(app), admin = client(app);
  const run = randomUUID();
  const emails = ['buyer', 'other', 'admin'].map(name => `reviews-${name}-${run}@example.test`);
  const orders = [];
  let categoryId;
  try {
    for (const [i, account] of [buyer, other, admin].entries()) await account.register(emails[i]);
    await db.execute("UPDATE users SET role='admin' WHERE email=?", [emails[2]]);
    for (const [i, account] of [buyer, other, admin].entries()) assert.equal((await account.login(emails[i])).status, 200);
    categoryId = (await db.execute('INSERT INTO categories (name) VALUES (?)', [run]))[0].insertId;
    const [item] = await db.execute(`INSERT INTO products (name, description, price, category_id)
      VALUES (?, 'Reviews fixture', 12.99, ?)`, [run, categoryId]);
    const productId = item.insertId;
    const path = `/products/${productId}/reviews`;
    const review = { rating: 5, comment: '  Great keyboard!  ' };
    const list = async (c = guest) => (await c.request('GET', path)).body;
    const rating = async () => {
      const { products } = (await guest.request('GET', `/products/search?q=${run}`)).body;
      return [products[0].averageRating, products[0].reviewCount];
    };
    for (const email of emails) {
      const [order] = await db.execute(`INSERT INTO orders (order_number,user_id,shipping_method_id,shipping_method_name,
        subtotal,shipping_cost,total,recipient_name,phone,address_line,city,region,postal_code)
        SELECT ?,u.id,m.id,m.name,12.99,m.cost,m.cost+12.99,'Test','0700000000','Street','City','Region','123456'
        FROM users u CROSS JOIN shipping_methods m WHERE u.email=? AND m.name='Standard'`, [randomUUID(), email]);
      orders.push(order.insertId);
      const [group] = await db.execute('INSERT INTO order_items (order_id) VALUES (?)', [order.insertId]);
      await db.execute(`INSERT INTO order_item_products (order_item_id,product_id,product_name,unit_price,quantity)
        VALUES (?,?,'Keyboard',12.99,1)`, [group.insertId, productId]);
    }
    await t.test('rejects guests, unpaid orders, invalid ratings, forged authors and missing CSRF tokens', async () => {
      assert.equal((await guest.request('POST', path, review)).status, 401);
      assert.equal((await buyer.request('POST', path, review)).status, 403);
      assert.equal((await buyer.post(path, review)).status, 403);
      assert.equal((await admin.post(path, review)).status, 403);
      assert.equal((await list(buyer)).canReview, false);
      for (const body of [{}, { rating: 0 }, { rating: 6 }, { rating: 1.5 }, { rating: '5' },
        { ...review, userId: 1 }, { ...review, comment: 123 }, { ...review, comment: 'a'.repeat(1001) }]) {
        assert.equal((await buyer.post(path, body)).status, 400);
      }
      assert.equal((await guest.request('GET', path + '?page=0')).status, 400);
    });
    await t.test('payment and shipping alone never unlock reviews for customers or administrators', async () => {
      for (const status of ['paid', 'shipped', 'cancelled']) {
        await db.execute('UPDATE orders SET status=? WHERE id IN (?, ?)', [status, orders[0], orders[2]]);
        for (const account of [buyer, admin]) {
          assert.equal((await list(account)).canReview, false);
          assert.equal((await account.post(path, review)).status, 403);
        }
      }
    });
    await t.test('one review per buyer, private author details and visible catalog averages', async () => {
      await db.execute("UPDATE orders SET status='delivered' WHERE id=?", [orders[0]]);
      await db.execute("UPDATE orders SET status='delivered' WHERE id=?", [orders[1]]);
      assert.equal((await list(buyer)).canReview, true);
      const posted = await Promise.all([buyer.post(path, review), buyer.post(path, review)]);
      assert.deepEqual(posted.map(r => r.status).sort(), [201, 409]);
      assert.equal((await list(buyer)).canReview, false);
      assert.equal((await other.post(path, { rating: 2 })).status, 201);
      const { reviews } = await list();
      assert.equal(reviews.length, 2);
      assert.equal(reviews[1].comment, 'Great keyboard!');
      assert.equal(reviews[1].author, 'Test C.');
      assert.equal('email' in reviews[1] || 'userId' in reviews[1], false);
      assert.deepEqual(await rating(), [3.5, 2]);
      assert.equal((await guest.request('GET', '/products/' + productId)).body.product.averageRating, 3.5);
    });
    await t.test('admins can review their own delivered purchases but only remove their own reviews via their account', async () => {
      assert.equal((await list(admin)).canReview, false);
      await db.execute("UPDATE orders SET status='delivered' WHERE id=?", [orders[2]]);
      assert.equal((await list(admin)).canReview, true);
      const posted = await admin.post(path, { rating: 5, comment: 'My purchase' });
      assert.equal(posted.status, 201);
      assert.equal((await admin.post(path, review)).status, 409);
      assert.deepEqual(await rating(), [4, 3]);
      const mine = '/users/me/reviews';
      const own = (await admin.request('GET', mine)).body.reviews;
      assert.deepEqual(own.map(r => r.id), [posted.body.id]);
      const target = mine + '/' + posted.body.id;
      assert.equal((await guest.request('GET', mine)).status, 401);
      assert.equal((await guest.request('DELETE', target)).status, 401);
      assert.equal((await buyer.mutate('DELETE', target)).status, 404);
      assert.equal((await admin.request('DELETE', target)).status, 403);
      assert.equal((await admin.mutate('DELETE', mine + '/0')).status, 400);
      const publicList = await list();
      assert.ok(publicList.reviews.every(r => !r.isMine));
      const adminList = await list(admin);
      assert.deepEqual(adminList.reviews.map(r => r.isMine), [true, false, false]);
      assert.equal((await admin.mutate('DELETE', mine + '/' + adminList.reviews[1].id)).status, 404);
      assert.equal((await admin.mutate('DELETE', target)).status, 204);
      assert.equal((await admin.mutate('DELETE', target)).status, 404);
      assert.equal((await list(admin)).canReview, true);
      assert.deepEqual(await rating(), [3.5, 2]);
    });
    await t.test('buyers can delete and replace their own review without changing other reviews', async () => {
      const mine = '/users/me/reviews';
      const [own] = (await other.request('GET', mine)).body.reviews;
      assert.equal((await other.mutate('DELETE', mine + '/' + own.id)).status, 204);
      assert.deepEqual((await other.request('GET', mine)).body.reviews, []);
      assert.deepEqual(await rating(), [5, 1]);
      assert.equal((await other.post(path, { rating: 2 })).status, 201);
      assert.deepEqual(await rating(), [3.5, 2]);
    });
    await t.test('only admins can moderate other reviews, with immediate updates to the average', async () => {
      const id = (await list()).reviews[0].id;
      const target = '/admin/reviews/' + id;
      assert.equal((await guest.request('GET', '/admin/reviews')).status, 401);
      assert.equal((await buyer.request('GET', '/admin/reviews')).status, 403);
      assert.equal((await buyer.mutate('DELETE', target)).status, 403);
      assert.equal((await admin.request('DELETE', target)).status, 403);
      assert.equal((await admin.mutate('PATCH', target, { isHidden: 1 })).status, 400);
      assert.equal((await admin.mutate('PATCH', target, { isHidden: true })).status, 204);
      assert.equal((await list()).reviews.length, 1);
      assert.deepEqual(await rating(), [5, 1]);
      assert.equal((await other.post(path, review)).status, 409);
      const all = (await admin.request('GET', '/admin/reviews')).body.reviews;
      assert.equal(all.find(r => r.id === id).isHidden, true);
      assert.equal((await admin.mutate('PATCH', target, { isHidden: false })).status, 204);
      assert.deepEqual(await rating(), [3.5, 2]);
      assert.equal((await admin.mutate('DELETE', target)).status, 204);
      assert.equal((await admin.mutate('DELETE', target)).status, 404);
      assert.deepEqual(await rating(), [5, 1]);
      // A review left under the previous policy stays private until delivery.
      await db.execute("UPDATE orders SET status='shipped' WHERE id=?", [orders[0]]);
      assert.deepEqual(await rating(), [null, 0]);
      assert.deepEqual((await list()).reviews, []);
      await db.execute("UPDATE orders SET status='cancelled' WHERE id=?", [orders[0]]);
      assert.deepEqual(await rating(), [null, 0]);
      assert.deepEqual((await list()).reviews, []);
      assert.equal((await buyer.post(path, review)).status, 403);
      await db.execute('UPDATE categories SET is_active=FALSE WHERE id=?', [categoryId]);
      assert.equal((await guest.request('GET', path)).status, 404);
      assert.equal((await other.post(path, review)).status, 403);
      const [own] = (await buyer.request('GET', '/users/me/reviews')).body.reviews;
      assert.equal((await buyer.mutate('DELETE', '/users/me/reviews/' + own.id)).status, 204);
    });
  } finally {
    try {
      if (orders.length) {
        await db.query('DELETE l FROM order_item_products l JOIN order_items i USING (order_item_id) WHERE i.order_id IN (?)', [orders]);
        await db.query('DELETE FROM order_items WHERE order_id IN (?)', [orders]);
        await db.query('DELETE FROM orders WHERE id IN (?)', [orders]);
      }
      await db.query('DELETE FROM users WHERE email IN (?)', [emails]);
      if (categoryId) {
        await db.execute('DELETE FROM products WHERE category_id=?', [categoryId]);
        await db.execute('DELETE FROM categories WHERE id=?', [categoryId]);
      }
    } finally { await db.end(); }
  }
});
