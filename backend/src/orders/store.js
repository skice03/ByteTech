import { withTransaction } from '../database.js';
import { HttpError } from '../errors.js';
import { releaseOrderStock, restoreOrderStock } from '../stock/store.js';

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
