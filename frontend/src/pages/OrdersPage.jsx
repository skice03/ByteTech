import { useEffect } from 'react';
import { Link } from 'react-router';
import { formatDate, formatPrice, useApi } from '../api.js';
import { OrderStatus } from '../components/OrderDetails.jsx';

export default function OrdersPage() {
  const { data, error, loading } = useApi('/orders');
  useEffect(() => { document.title = 'Your orders · ByteTech'; }, []);
  return (
    <section>
      <div className="page-heading"><h1>Your orders</h1><Link to="/">Continue shopping</Link></div>
      {loading && <p role="status">Loading orders…</p>}
      {error && <p className="error" role="alert">{error.message}</p>}
      {data?.orders.length === 0 && <div className="panel">
        <p>You have not placed any orders yet.</p>
        <Link to="/products">Browse products</Link>
      </div>}
      {data?.orders.length > 0 && <ul className="order-list">
        {data.orders.map(order => <li key={order.id} className="panel order-card">
          <div className="order-card-head">
            <Link to={`/orders/${order.id}`} className="order-number">Order {order.orderNumber}</Link>
            <OrderStatus status={order.status} />
          </div>
          <p className="muted">{formatDate(order.createdAt)} · {order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}</p>
          <ul className="order-card-items">
            {order.items.map((item, index) => <li key={`${item.productId}-${index}`}>{item.quantity} × {item.productName}</li>)}
          </ul>
          <div className="order-card-foot">
            <strong>{formatPrice(order.total)}</strong>
            {order.status === 'new'
              ? <Link className="primary button-link" to={`/orders/${order.id}/payment`}>Pay now</Link>
              : <Link to={`/orders/${order.id}`}>View details</Link>}
          </div>
        </li>)}
      </ul>}
    </section>
  );
}
