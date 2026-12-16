import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { assertPayableTotal, Money } from '../src/money.js';
import { readConfig } from '../src/config.js';
import { createDatabase, withTransaction } from '../src/database.js';
import { availableStock } from '../src/stock/store.js';

// Create a standalone order for local payment testing.
export function createDemoOrder(db, email) {
  return withTransaction(db, async tx => {
    const [[contact]] = await tx.execute(`SELECT u.id, l.recipient_name, l.phone, a.address_line, a.city, a.region, a.postal_code
      FROM users u JOIN user_address_links l ON l.user_id = u.id JOIN user_addresses a ON a.id = l.address_id
      WHERE u.email = ? ORDER BY a.id LIMIT 1`, [email]);
    if (!contact) throw new Error('Register this customer and save a delivery address first.');
    const [[product]] = await tx.query(`SELECT p.id, p.name, p.price FROM products p JOIN categories c ON c.id = p.category_id
      WHERE p.is_active AND c.is_active AND (${availableStock}) > 0 AND p.price > 0 ORDER BY p.id LIMIT 1`);
    const [[shipping]] = await tx.query('SELECT id, name, cost FROM shipping_methods WHERE is_active ORDER BY cost, id LIMIT 1');
    if (!product || !shipping) throw new Error('Apply migrations and seed the catalog before creating a demo order.');
    const total = new Money(product.price).plus(shipping.cost).toFixed(2);
    assertPayableTotal(total);
    const [order] = await tx.execute(`INSERT INTO orders (order_number, user_id, shipping_method_id, shipping_method_name,
      subtotal, shipping_cost, total, recipient_name, phone, address_line, city, region, postal_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      'BT-' + randomUUID(), contact.id, shipping.id, shipping.name, product.price, shipping.cost, total,
      contact.recipient_name, contact.phone, contact.address_line, contact.city, contact.region, contact.postal_code
    ]);
    const [line] = await tx.execute('INSERT INTO order_items (order_id) VALUES (?)', [order.insertId]);
    await tx.execute(`INSERT INTO order_item_products (order_item_id, product_id, product_name, unit_price, quantity)
      VALUES (?, ?, ?, ?, 1)`, [line.insertId, product.id, product.name, product.price]);
    return order.insertId;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = readConfig();
  const db = createDatabase(config.database);
  try {
    if (process.env.NODE_ENV === 'production' || !process.argv[2]) throw new Error('Use a development database and pass a customer email.');
    const id = await createDemoOrder(db, process.argv[2]);
    console.log(config.corsOrigin + '/orders/' + id + '/payment');
  } catch (error) {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  } finally { await db.end(); }
}
