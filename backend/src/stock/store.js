import { HttpError } from '../errors.js';

function activeHolds(excludeOrder = '') {
  return `SELECT COALESCE(SUM(line.quantity), 0)
    FROM order_item_products line JOIN stock_reservations hold USING (order_item_id)
    JOIN order_items item USING (order_item_id)
    WHERE line.product_id = p.id AND hold.status = 'reserved' ${excludeOrder}
    AND (hold.expires_at > UTC_TIMESTAMP() OR EXISTS (
      SELECT 1 FROM payments payment WHERE payment.order_id = item.order_id AND payment.status = 'pending'
    ))`;
}

function sellableStock(excludeOrder = '') {
  return `CAST(GREATEST(0, CAST(p.stock_quantity AS SIGNED) - (${activeHolds(excludeOrder)})) AS UNSIGNED)`;
}

// Units held by active reservations for product alias p. A9 stock edits must keep at least this many on hand.
export const reservedStock = `CAST((${activeHolds()}) AS UNSIGNED)`;
export const availableStock = sellableStock();
const stockForOrder = sellableStock('AND item.order_id <> ?');

async function orderGroups(tx, orderId) {
  const [lines] = await tx.execute(`SELECT line.product_id AS productId, line.quantity, hold.status
    FROM order_items item LEFT JOIN order_item_products line USING (order_item_id)
    LEFT JOIN stock_reservations hold USING (order_item_id) WHERE item.order_id = ?`, [orderId]);
  return lines;
}

function demandByProduct(lines) {
  const demand = new Map();
  for (const { productId, quantity } of lines) {
    if (productId === null) throw new HttpError(409, 'An order item has no products.');
    demand.set(productId, (demand.get(productId) ?? 0) + quantity);
  }
  return [...demand].sort(([first], [second]) => first - second);
}

async function lockProducts(tx, demand) {
  // Point reads force the same lock order across overlapping baskets.
  for (const [productId] of demand) {
    await tx.execute('SELECT id FROM products WHERE id = ? FOR UPDATE', [productId]);
  }
}

// Use READ COMMITTED and lock or insert the order row before its first payment attempt.
export async function reserveOrderStock(tx, orderId) {
  const lines = await orderGroups(tx, orderId);
  if (!lines.length) throw new HttpError(409, 'Order has no items.');
  const demand = demandByProduct(lines);
  if (lines.some(line => line.status === 'consumed')) {
    throw new HttpError(409, 'Order stock requires reconciliation.');
  }
  await lockProducts(tx, demand);
  for (const [productId, quantity] of demand) {
    const [[product]] = await tx.execute(`SELECT ${stockForOrder} AS available, p.is_active AND c.is_active AS active
      FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ?`, [orderId, productId]);
    if (!product?.active || quantity > Number(product.available)) {
      throw new HttpError(409, 'Order quantity exceeds available stock.');
    }
  }
  await tx.execute(`INSERT INTO stock_reservations (order_item_id, status, expires_at)
    SELECT order_item_id, 'reserved', UTC_TIMESTAMP() + INTERVAL 24 HOUR FROM order_items WHERE order_id = ?
    ON DUPLICATE KEY UPDATE status = 'reserved', expires_at = UTC_TIMESTAMP() + INTERVAL 24 HOUR`, [orderId]);
}

export async function releaseOrderStock(tx, orderId) {
  const lines = (await orderGroups(tx, orderId)).filter(line => line.status === 'reserved');
  await lockProducts(tx, demandByProduct(lines));
  await tx.execute(`UPDATE stock_reservations hold JOIN order_items item USING (order_item_id)
    SET hold.status = 'released' WHERE item.order_id = ? AND hold.status = 'reserved'`, [orderId]);
}

export async function deductOrderStock(tx, orderId) {
  const lines = await orderGroups(tx, orderId);
  if (!lines.length || lines.some(line => line.status !== 'reserved')) {
    throw new HttpError(409, 'Order stock reservation is missing.');
  }
  const demand = demandByProduct(lines);
  await lockProducts(tx, demand);
  for (const [productId, quantity] of demand) {
    const [result] = await tx.execute(`UPDATE products SET stock_quantity = stock_quantity - ?
      WHERE id = ? AND stock_quantity >= ?`, [quantity, productId, quantity]);
    if (!result.affectedRows) throw new HttpError(409, 'Reserved inventory is no longer available.');
  }
  await tx.execute(`UPDATE stock_reservations hold JOIN order_items item USING (order_item_id)
    SET hold.status = 'consumed' WHERE item.order_id = ?`, [orderId]);
}

export async function restoreOrderStock(tx, orderId) {
  const lines = await orderGroups(tx, orderId);
  if (!lines.length || lines.some(line => line.status !== 'consumed')) {
    throw new HttpError(409, 'Order stock deduction requires reconciliation.');
  }
  const demand = demandByProduct(lines);
  await lockProducts(tx, demand);
  for (const [productId, quantity] of demand) {
    await tx.execute('UPDATE products SET stock_quantity = stock_quantity + ? WHERE id = ?', [quantity, productId]);
  }
}
