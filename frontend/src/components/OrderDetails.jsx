import { Link } from 'react-router';
import { formatDate, formatPrice } from '../api.js';
import { AddressText } from './AddressForm.jsx';

export const statusLabels = {
  new: 'Awaiting payment', paid: 'Paid', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled'
};

export function OrderStatus({ status }) {
  return <span className={`order-status status-${status}`}>{statusLabels[status] ?? status}</span>;
}

// Purchased items, delivery and totals, all read from the order's own snapshot.
export default function OrderDetails({ order, productLinks = true }) {
  return <div className="order-details">
    <p className="muted">Placed {formatDate(order.createdAt)}</p>
    <section aria-labelledby={`items-${order.id}`}>
      <h2 id={`items-${order.id}`}>Items</h2>
      <ul className="order-lines">
        {order.items.map((item, index) => <li key={`${item.productId}-${index}`}>
          <span className="order-line-name">
            {productLinks ? <Link to={`/products/${item.productId}`}>{item.productName}</Link> : item.productName}
            <span className="muted"> · {item.quantity} × {formatPrice(item.unitPrice)}</span>
          </span>
          <strong>{formatPrice(item.lineTotal)}</strong>
        </li>)}
      </ul>
    </section>
    <div className="order-columns">
      <section>
        <h2>Delivery</h2>
        <p className="delivery-method">{order.shippingMethodName}</p>
        <AddressText address={order.delivery} />
      </section>
      <section>
        <h2>Total</h2>
        <dl className="totals">
          <div><dt>Products</dt><dd>{formatPrice(order.subtotal)}</dd></div>
          <div><dt>Delivery</dt><dd>{formatPrice(order.shippingCost)}</dd></div>
          <div className="grand-total"><dt>Total</dt><dd>{formatPrice(order.total)}</dd></div>
        </dl>
      </section>
    </div>
  </div>;
}
