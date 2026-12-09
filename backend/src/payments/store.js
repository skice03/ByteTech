import { randomUUID } from 'node:crypto';
import { withTransaction } from '../database.js';
import { HttpError } from '../errors.js';
import { deductOrderStock, releaseOrderStock, reserveOrderStock } from '../stock/store.js';
import { minorUnits } from './stripe.js';

const orderFields = 'id, order_number AS orderNumber, status, total';
async function ownedOrder(db, userId, orderId, lock = false) {
  const [[order]] = await db.execute('SELECT ' + orderFields + ' FROM orders WHERE id = ? AND user_id = ?' +
    (lock ? ' FOR UPDATE' : ''), [orderId, userId]);
  if (!order) throw new HttpError(404, 'Order not found.');
  return order;
}

async function expireAttempt(tx, payment) {
  if (payment.status !== 'pending') return;
  await releaseOrderStock(tx, payment.order_id);
  await tx.execute("UPDATE payments SET status = 'cancelled' WHERE id = ?", [payment.id]);
}

function assertMatchingSession(session, payment, order) {
  if (session.mode !== 'payment' || session.currency !== 'ron' || session.amount_total !== minorUnits(payment.amount) ||
      payment.amount !== order.total || session.client_reference_id !== String(order.id) ||
      session.metadata?.attempt !== payment.idempotency_key || !session.id?.startsWith('cs_test_') ||
      (payment.stripe_checkout_session_id && payment.stripe_checkout_session_id !== session.id)) {
    throw new HttpError(400, 'Stripe session does not match the stored order.');
  }
}

export function paymentStore(db) {
  return {
    readOrder: (userId, orderId) => ownedOrder(db, userId, orderId),
    prepare(userId, orderId) {
      return withTransaction(db, async tx => {
        const order = await ownedOrder(tx, userId, orderId, true);
        if (order.status !== 'new') throw new HttpError(409, 'This order is no longer payable.');
        const units = minorUnits(order.total);
        if (units < 1 || units > 99999999) throw new HttpError(409, 'Order total outside the supported payment range.');
        let [[attempt]] = await tx.execute(`SELECT id, amount, idempotency_key AS idempotencyKey,
          stripe_checkout_session_id AS sessionId, created_at AS createdAt
          FROM payments WHERE order_id = ? AND status = 'pending' FOR UPDATE`, [orderId]);
        if (!attempt) {
          await reserveOrderStock(tx, orderId);
          const key = randomUUID();
          const [row] = await tx.execute('INSERT INTO payments (order_id, amount, idempotency_key) VALUES (?, ?, ?)',
            [orderId, order.total, key]);
          attempt = { id: row.insertId, amount: order.total, idempotencyKey: key, sessionId: null, createdAt: new Date() };
        }
        if (attempt.amount !== order.total) throw new HttpError(409, 'Order total changed during payment.');
        return { ...attempt, orderId, orderNumber: order.orderNumber };
      }, { readCommitted: true });
    },
    async recordSession(attempt, session) {
      return withTransaction(db, async tx => {
        const [[order]] = await tx.execute('SELECT id, total FROM orders WHERE id = ? FOR UPDATE', [attempt.orderId]);
        const [[payment]] = await tx.execute('SELECT * FROM payments WHERE id = ? AND order_id = ? FOR UPDATE',
          [attempt.id, attempt.orderId]);
        if (!payment) throw new HttpError(409, 'Payment attempt not found.');
        assertMatchingSession(session, payment, order);
        await tx.execute('UPDATE payments SET stripe_checkout_session_id = ? WHERE id = ?', [session.id, payment.id]);
        if (session.status === 'expired') await expireAttempt(tx, payment);
      }, { readCommitted: true });
    },
    async applyEvent(event) {
      const session = event.data.object;
      // The attempt is committed before contacting Stripe, even if its API response is lost.
      const [[match]] = await db.execute('SELECT id, order_id FROM payments WHERE idempotency_key = ?', [session.metadata.attempt]);
      if (!match) return; // A separate ByteTech installation can share the sandbox listener.
      return withTransaction(db, async tx => {
        const [[order]] = await tx.execute('SELECT id, status, total FROM orders WHERE id = ? FOR UPDATE', [match.order_id]);
        const [[payment]] = await tx.execute('SELECT * FROM payments WHERE id = ? FOR UPDATE', [match.id]);
        const [[seen]] = await tx.execute('SELECT payment_id FROM payment_events WHERE stripe_event_id = ?', [event.id]);
        if (seen) return;
        assertMatchingSession(session, payment, order);
        await tx.execute('INSERT INTO payment_events (stripe_event_id, payment_id, event_type) VALUES (?, ?, ?)',
          [event.id, payment.id, event.type]);
        await tx.execute('UPDATE payments SET stripe_checkout_session_id = ? WHERE id = ?', [session.id, payment.id]);
        if (event.type === 'checkout.session.expired') {
          await expireAttempt(tx, payment);
          return;
        }
        if (session.payment_status !== 'paid' || payment.status === 'succeeded') return;
        if (order.status !== 'new' || payment.status !== 'pending' || !session.payment_intent?.startsWith('pi_')) {
          throw new HttpError(409, 'Unexpected payment state. Reconcile this order.');
        }
        await deductOrderStock(tx, order.id);
        await tx.execute("UPDATE payments SET status = 'succeeded', stripe_payment_intent_id = ? WHERE id = ?",
          [session.payment_intent, payment.id]);
        await tx.execute("UPDATE orders SET status = 'paid', stock_deducted_at = UTC_TIMESTAMP() WHERE id = ?", [order.id]);
      }, { readCommitted: true });
    }
  };
}
