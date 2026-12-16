import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { useApi } from '../api.js';
import OrderDetails, { OrderStatus } from '../components/OrderDetails.jsx';
import Status from '../components/Status.jsx';

export default function OrderPage() {
  const { orderId } = useParams();
  const { data, error, loading } = useApi(`/orders/${orderId}`);
  const order = data?.order;
  useEffect(() => { document.title = `${order ? `Order ${order.orderNumber}` : 'Order'} · ByteTech`; }, [order]);

  if (error) {
    // A missing order and another customer's order both come back as 404.
    return <Status title={[400, 404].includes(error.status) ? 'Order not found' : 'Could not load this order'}>
      <p>{error.message}</p>
      <Link to="/orders">Back to your orders</Link>
    </Status>;
  }
  if (loading || !order) return <p role="status">Loading order…</p>;
  return (
    <article className="panel">
      <nav className="breadcrumbs" aria-label="Breadcrumb"><Link to="/orders">Your orders</Link></nav>
      <div className="page-heading">
        <h1>Order {order.orderNumber}</h1>
        <OrderStatus status={order.status} />
      </div>
      {order.status === 'new' && <p><Link className="primary button-link" to={`/orders/${order.id}/payment`}>Pay for this order</Link></p>}
      <OrderDetails order={order} />
    </article>
  );
}
