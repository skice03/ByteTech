import { Router } from 'express';
import { HttpError } from '../errors.js';
import { money } from '../money.js';
import { formatOrder, orderColumns, orderLines } from '../orders/history.js';
import { allowedTransitions } from '../orders/store.js';
import { pathId } from '../validation.js';
import { adminPageSize } from './catalog.js';
import { orderListQuery } from './validation.js';

const customerColumns = 'u.id AS customerId, u.email AS customerEmail, u.first_name AS customerFirstName, u.last_name AS customerLastName';
const customer = row => ({ id: row.customerId, email: row.customerEmail, firstName: row.customerFirstName, lastName: row.customerLastName });

export function createAdminOrderStore(db) {
  return {
    async listOrders({ status, page }) {
      const where = status ? 'WHERE o.status = ?' : '';
      const params = status ? [status] : [];
      const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM orders o ${where}`, params);
      const [rows] = await db.execute(`SELECT ${orderColumns}, ${customerColumns}
        FROM orders o JOIN users u ON u.id = o.user_id ${where}
        ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?`, [...params, String(adminPageSize), String((page - 1) * adminPageSize)]);
      const lines = await orderLines(db, rows.map(row => row.id));
      return {
        orders: rows.map(row => ({ ...formatOrder(row, lines.get(row.id)), customer: customer(row) })),
        pagination: { page, pageSize: adminPageSize, totalItems: Number(total), totalPages: Math.ceil(Number(total) / adminPageSize) }
      };
    },
    async findOrder(orderId) {
      const [[row]] = await db.execute(`SELECT ${orderColumns}, ${customerColumns},
        o.stock_deducted_at AS stockDeductedAt, o.stock_restored_at AS stockRestoredAt
        FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?`, [orderId]);
      if (!row) return null;
      const [payments] = await db.execute(`SELECT id, status, amount, created_at AS createdAt,
        stripe_checkout_session_id AS checkoutSessionId FROM payments WHERE order_id = ? ORDER BY id`, [orderId]);
      const [holds] = await db.execute(`SELECT hold.status, COUNT(*) AS groupCount FROM stock_reservations hold
        JOIN order_items item USING (order_item_id) WHERE item.order_id = ? GROUP BY hold.status`, [orderId]);
      const pending = payments.some(payment => payment.status === 'pending');
      return {
        ...formatOrder(row, (await orderLines(db, [row.id])).get(row.id)),
        customer: customer(row),
        payments: payments.map(payment => ({ ...payment, amount: money(payment.amount) })),
        stock: {
          deductedAt: row.stockDeductedAt, restoredAt: row.stockRestoredAt,
          reservations: Object.fromEntries(holds.map(hold => [hold.status, Number(hold.groupCount)]))
        },
        allowedTransitions: allowedTransitions(row, pending)
      };
    }
  };
}

export function adminOrderRoutes({ store }) {
  const router = Router();
  router.get('/', async (req, res) => res.json(await store.listOrders(orderListQuery(req.query))));
  router.get('/:id', async (req, res) => {
    const order = await store.findOrder(pathId(req.params.id, 'order'));
    if (!order) throw new HttpError(404, 'Order not found.');
    res.json({ order });
  });
  return router;
}
