import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { apiWrite, formatDate, formatPrice, useApi } from '../api.js';
import OrderDetails, { OrderStatus, statusLabels } from '../components/OrderDetails.jsx';
import Status from '../components/Status.jsx';

const actions = {
  shipped: ['Mark as shipped', 'primary'],
  delivered: ['Mark as delivered', 'primary'],
  cancelled: ['Cancel order', 'danger']
};

export default function AdminOrderPage({ userId }) {
  const { orderId } = useParams();
  const { data, error, loading, reload } = useApi(`/admin/orders/${orderId}`);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const order = data?.order;
  useEffect(() => { document.title = `${order ? `Order ${order.orderNumber}` : 'Order'} · Administration · ByteTech`; }, [order]);

  async function change(status) {
    if (status === 'cancelled' && !confirming) { setConfirming(true); return; }
    setBusy(true);
    setProblem('');
    setNotice('');
    try {
      await apiWrite('PATCH', `/admin/orders/${orderId}/status`, { status }, userId);
      setNotice(`Order marked ${statusLabels[status].toLowerCase()}.`);
      reload();
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  if (error) {
    return <Status title={[400, 404].includes(error.status) ? 'Order not found' : 'Could not load this order'}>
      <p>{error.message}</p><Link to="/admin">Back to orders</Link>
    </Status>;
  }
  if (loading || !order) return <p role="status">Loading order…</p>;
  const pendingPayment = order.payments.some(payment => payment.status === 'pending');
  return (
    <article className="panel">
      <nav className="breadcrumbs" aria-label="Breadcrumb"><Link to="/admin">Orders</Link></nav>
      <div className="page-heading">
        <h2>Order {order.orderNumber}</h2>
        <OrderStatus status={order.status} />
      </div>
      <p>Customer: <strong>{order.customer.firstName} {order.customer.lastName}</strong> · {order.customer.email}</p>

      <div className="admin-actions" aria-live="polite">
        {order.allowedTransitions.map(status => <button key={status} type="button" disabled={busy}
          className={actions[status][1]} onClick={() => change(status)}>
          {status === 'cancelled' && confirming ? 'Confirm cancellation' : actions[status][0]}
        </button>)}
        {confirming && <button type="button" onClick={() => setConfirming(false)}>Keep order</button>}
        {order.status === 'new' && <p className="muted small">Only a confirmed Stripe payment marks an order paid.
          {pendingPayment && ' A Stripe Checkout session is open; it must expire before the order can be cancelled.'}</p>}
        {!order.allowedTransitions.length && order.status !== 'new' && <p className="muted small">No further status changes.</p>}
      </div>
      {notice && <p className="success" role="status">{notice}</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      {confirming && <p className="error">Cancelling {order.status === 'paid' ? 'returns the purchased units to stock. Refund the payment in Stripe separately.' : 'releases the reserved stock.'}</p>}

      <OrderDetails order={order} />

      <section className="payments-section">
        <h2>Payments</h2>
        {order.payments.length === 0 ? <p className="muted">No payment attempts yet.</p> : <ul className="plain-list">
          {order.payments.map(payment => <li key={payment.id}>
            {formatDate(payment.createdAt)} · {formatPrice(payment.amount)} · <strong>{payment.status}</strong>
          </li>)}
        </ul>}
        <p className="muted small">
          Stock: {order.stock.deductedAt ? `deducted ${formatDate(order.stock.deductedAt)}` : 'not deducted'}
          {order.stock.restoredAt ? `, restored ${formatDate(order.stock.restoredAt)}` : ''}
          {Object.keys(order.stock.reservations).length > 0 &&
            ` · holds: ${Object.entries(order.stock.reservations).map(([state, count]) => `${count} ${state}`).join(', ')}`}
        </p>
      </section>
    </article>
  );
}
