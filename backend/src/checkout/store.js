import { createHash } from 'node:crypto';
import { withTransaction } from '../database.js';
import { HttpError } from '../errors.js';
import { assertPayableTotal, money, Money } from '../money.js';
import { cartVersion } from '../cart/totals.js';
import { availableStock, reserveOrderStock } from '../stock/store.js';

// The same customer and checkout key always produce the same order number, so a repeated
// submission (double click, network retry, second tab) finds the order instead of creating another.
export function orderNumberFor(userId, checkoutKey) {
  return 'BT-' + createHash('sha256').update(`${userId}:${checkoutKey.toLowerCase()}`).digest('hex').slice(0, 16).toUpperCase();
}

const orderSummary = 'id, order_number AS orderNumber, status, subtotal, shipping_cost AS shippingCost, total';

async function existingOrder(connection, userId, orderNumber) {
  const [[order]] = await connection.execute(`SELECT ${orderSummary}, user_id AS userId FROM orders WHERE order_number = ?`, [orderNumber]);
  if (!order) return null;
  if (order.userId !== userId) throw new HttpError(409, 'Checkout could not be completed. Reload the page and try again.');
  const { userId: owner, ...summary } = order;
  return summary;
}

async function lockedCart(tx, userId) {
  // Same lock order as the cart API: products first (ascending ID), then the customer's cart rows.
  const [planned] = await tx.execute('SELECT product_id AS productId FROM cart_items WHERE user_id = ? ORDER BY product_id', [userId]);
  for (const { productId } of planned) {
    await tx.execute('SELECT id FROM products WHERE id = ? FOR UPDATE', [productId]);
  }
  const [lines] = await tx.execute(`SELECT item.product_id AS productId, item.quantity, p.name, p.price,
    p.is_active AND c.is_active AS active, ${availableStock} AS available
    FROM cart_items item JOIN products p ON p.id = item.product_id JOIN categories c ON c.id = p.category_id
    WHERE item.user_id = ? ORDER BY item.product_id FOR UPDATE`, [userId]);
  const lockedIds = new Set(planned.map(line => line.productId));
  if (lines.some(line => !lockedIds.has(line.productId))) {
    throw new HttpError(409, 'Your cart changed while placing the order. Review it and try again.');
  }
  return lines;
}

export function createCheckoutStore(db) {
  return {
    async listShippingMethods() {
      const [rows] = await db.execute('SELECT id, name, cost FROM shipping_methods WHERE is_active = TRUE ORDER BY cost, id');
      return rows;
    },
    async placeOrder(userId, { addressId, shippingMethodId, checkoutKey, deliveryReview, cartVersion: reviewedVersion }) {
      const orderNumber = orderNumberFor(userId, checkoutKey);
      try {
        return await withTransaction(db, async tx => {
          const repeated = await existingOrder(tx, userId, orderNumber);
          if (repeated) return { order: repeated, created: false };

          const [[address]] = await tx.execute(`SELECT link.recipient_name AS recipientName, link.phone,
            a.address_line AS addressLine, a.city, a.region, a.postal_code AS postalCode
            FROM user_address_links link JOIN user_addresses a ON a.id = link.address_id
            WHERE link.user_id = ? AND link.address_id = ?`, [userId, addressId]);
          if (!address) throw new HttpError(404, 'Delivery address not found. Choose one of your saved addresses.');
          const [[shipping]] = await tx.execute('SELECT id, name, cost FROM shipping_methods WHERE id = ? AND is_active = TRUE',
            [shippingMethodId]);
          if (!shipping) throw new HttpError(409, 'That delivery method is not available. Choose another one.');

          // A saved address can keep its ID when its recipient changes in another tab.
          if (deliveryReview && (address.recipientName !== deliveryReview.recipientName || address.phone !== deliveryReview.phone ||
            shipping.name !== deliveryReview.methodName || money(shipping.cost) !== deliveryReview.cost)) {
            throw new HttpError(409, 'Delivery details changed. Review the address and delivery cost again.');
          }

          const lines = await lockedCart(tx, userId);
          if (!lines.length || (reviewedVersion && reviewedVersion !== cartVersion(lines))) {
            // A concurrent retry may have committed while this request waited for locks.
            const committed = await existingOrder(tx, userId, orderNumber);
            if (committed) return { order: committed, created: false };
            if (!lines.length) throw new HttpError(409, 'Your cart is empty.');
            throw new HttpError(409, 'Your cart or product prices changed. Review the updated order before placing it.');
          }
          for (const line of lines) {
            if (!Number(line.active)) throw new HttpError(409, `${line.name} is no longer available. Remove it from your cart.`);
            if (line.quantity > Number(line.available)) {
              throw new HttpError(409, `Only ${line.available} × ${line.name} can be ordered right now. Update your cart.`);
            }
          }
          const subtotal = lines.reduce((sum, line) => sum.plus(new Money(line.price).times(line.quantity)), new Money(0));
          const total = subtotal.plus(shipping.cost);
          assertPayableTotal(total);

          const [order] = await tx.execute(`INSERT INTO orders (order_number, user_id, shipping_method_id, shipping_method_name,
            subtotal, shipping_cost, total, recipient_name, phone, address_line, city, region, postal_code)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
            orderNumber, userId, shipping.id, shipping.name, subtotal.toFixed(2), new Money(shipping.cost).toFixed(2),
            total.toFixed(2), address.recipientName, address.phone, address.addressLine, address.city, address.region,
            address.postalCode
          ]);
          // One order-item group per cart line; each group gets its own stock reservation.
          for (const line of lines) {
            const [group] = await tx.execute('INSERT INTO order_items (order_id) VALUES (?)', [order.insertId]);
            await tx.execute(`INSERT INTO order_item_products (order_item_id, product_id, product_name, unit_price, quantity)
              VALUES (?, ?, ?, ?, ?)`, [group.insertId, line.productId, line.name, line.price, line.quantity]);
          }
          await reserveOrderStock(tx, order.insertId);
          // A different product may have been added in another tab after we locked these lines.
          await tx.execute(`DELETE FROM cart_items WHERE user_id = ? AND product_id IN (
            SELECT line.product_id FROM order_items item JOIN order_item_products line USING (order_item_id)
            WHERE item.order_id = ?
          )`, [userId, order.insertId]);
          const [[saved]] = await tx.execute(`SELECT ${orderSummary} FROM orders WHERE id = ?`, [order.insertId]);
          return { order: saved, created: true };
        }, { readCommitted: true });
      } catch (error) {
        // Two identical requests raced past the first lookup; the loser returns the winner's order.
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        const order = await existingOrder(db, userId, orderNumber);
        if (!order) throw error;
        return { order, created: false };
      }
    }
  };
}
