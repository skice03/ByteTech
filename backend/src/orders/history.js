import { Router } from 'express';
import { HttpError } from '../errors.js';
import { Money, money } from '../money.js';
import { pathId } from '../validation.js';

// Orders are read from their own snapshot columns (name, unit price, quantity, address, delivery),
// so later catalog edits never change what a customer bought.
const orderColumns = `o.id, o.order_number AS orderNumber, o.status, o.created_at AS createdAt,
  o.subtotal, o.shipping_cost AS shippingCost, o.total, o.shipping_method_name AS shippingMethodName,
  o.recipient_name AS recipientName, o.phone, o.address_line AS addressLine, o.city, o.region, o.postal_code AS postalCode`;

export async function orderLines(db, orderIds) {
  if (!orderIds.length) return new Map();
  const [rows] = await db.query(`SELECT item.order_id AS orderId, line.product_id AS productId, line.product_name AS productName,
    line.unit_price AS unitPrice, line.quantity
    FROM order_items item JOIN order_item_products line USING (order_item_id)
    WHERE item.order_id IN (?) ORDER BY item.order_id, item.order_item_id, line.product_id`, [orderIds]);
  const byOrder = new Map(orderIds.map(id => [id, []]));
  for (const row of rows) {
    byOrder.get(row.orderId).push({
      productId: row.productId, productName: row.productName, unitPrice: money(row.unitPrice), quantity: row.quantity,
      lineTotal: new Money(row.unitPrice).times(row.quantity).toFixed(2)
    });
  }
  return byOrder;
}

export function formatOrder(row, items) {
  return {
    id: row.id, orderNumber: row.orderNumber, status: row.status, createdAt: row.createdAt,
    subtotal: money(row.subtotal), shippingCost: money(row.shippingCost), total: money(row.total), currency: 'RON',
    shippingMethodName: row.shippingMethodName,
    delivery: {
      recipientName: row.recipientName, phone: row.phone, addressLine: row.addressLine,
      city: row.city, region: row.region, postalCode: row.postalCode
    },
    itemCount: items.reduce((count, item) => count + item.quantity, 0),
    items
  };
}

export { orderColumns };

export function createOrderHistoryStore(db) {
  return {
    async listOrders(userId) {
      const [rows] = await db.execute(`SELECT ${orderColumns} FROM orders o WHERE o.user_id = ?
        ORDER BY o.created_at DESC, o.id DESC`, [userId]);
      const lines = await orderLines(db, rows.map(row => row.id));
      return rows.map(row => formatOrder(row, lines.get(row.id)));
    },
    async findOrder(userId, orderId) {
      const [[row]] = await db.execute(`SELECT ${orderColumns} FROM orders o WHERE o.id = ? AND o.user_id = ?`, [orderId, userId]);
      if (!row) return null;
      return formatOrder(row, (await orderLines(db, [row.id])).get(row.id));
    }
  };
}

export function createOrderHistoryRoutes({ store, security }) {
  const router = Router();
  router.get('/orders', security.requireLogin, async (req, res) => {
    res.json({ orders: await store.listOrders(req.account.user.id) });
  });
  router.get('/orders/:id', security.requireLogin, async (req, res) => {
    const order = await store.findOrder(req.account.user.id, pathId(req.params.id, 'order'));
    // Another customer's order looks exactly like a missing one.
    if (!order) throw new HttpError(404, 'Order not found.');
    res.json({ order });
  });
  return router;
}
