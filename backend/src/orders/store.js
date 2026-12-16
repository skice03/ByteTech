import { withTransaction } from '../database.js';
import { HttpError } from '../errors.js';
import { releaseOrderStock, restoreOrderStock } from '../stock/store.js';

// Fulfilment steps an administrator may take. Paid is set only by the verified Stripe webhook.
export const fulfilmentSteps = { paid: 'shipped', shipped: 'delivered' };

export function allowedTransitions(order, hasPendingPayment) {
  const next = [];
  if (fulfilmentSteps[order.status]) next.push(fulfilmentSteps[order.status]);
  if (order.status === 'paid' || (order.status === 'new' && !hasPendingPayment)) next.push('cancelled');
  return next;
}

export function cancelOrder(db, orderId) {
  return withTransaction(db, async tx => {
    const [[order]] = await tx.execute(`SELECT status, stock_deducted_at, stock_restored_at
      FROM orders WHERE id = ? FOR UPDATE`, [orderId]);
    if (!order) throw new HttpError(404, 'Order not found.');
    if (order.status === 'cancelled') return { id: orderId, status: 'cancelled' };
    if (!['new', 'paid'].includes(order.status)) throw new HttpError(409, 'Only new or paid orders can be cancelled.');
    if (order.status === 'new') {
      const [[pending]] = await tx.execute("SELECT id FROM payments WHERE order_id = ? AND status = 'pending' LIMIT 1", [orderId]);
      if (pending) throw new HttpError(409, 'The payment attempt must expire or be reconciled before cancellation.');
      await releaseOrderStock(tx, orderId);
    }
    const restore = Boolean(order.stock_deducted_at && !order.stock_restored_at);
    if (restore) await restoreOrderStock(tx, orderId);
    await tx.execute(`UPDATE orders SET status = 'cancelled',
      stock_restored_at = IF(?, UTC_TIMESTAMP(), stock_restored_at) WHERE id = ?`, [restore, orderId]);
    return { id: orderId, status: 'cancelled' };
  }, { readCommitted: true });
}

export function advanceOrder(db, orderId, status) {
  return withTransaction(db, async tx => {
    const [[order]] = await tx.execute('SELECT status FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    if (!order) throw new HttpError(404, 'Order not found.');
    // Repeating the same step (double click, retry) is harmless.
    if (order.status === status) return { id: orderId, status };
    if (fulfilmentSteps[order.status] !== status) {
      throw new HttpError(409, `A ${order.status} order cannot be marked ${status}.`);
    }
    await tx.execute('UPDATE orders SET status = ? WHERE id = ?', [status, orderId]);
    return { id: orderId, status };
  }, { readCommitted: true });
}
