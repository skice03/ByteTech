import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { apiWrite, formatPrice, useApi } from '../api.js';
import OrderDetails, { OrderStatus } from '../components/OrderDetails.jsx';
import Status from '../components/Status.jsx';

const maxChecks = 10;

export default function PaymentPage({ userId }) {
  const { orderId } = useParams();
  const [query] = useSearchParams();
  const returned = query.get('return') === 'success';
  // Payment status (A6 endpoint) and the order's purchased details (A8 endpoint).
  const payment = useApi('/orders/' + orderId + '/payment');
  const details = useApi('/orders/' + orderId);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState('');
  const [checks, setChecks] = useState(0);
  const order = payment.data?.order;
  const waiting = returned && order?.status === 'new';
  useEffect(() => { document.title = `${order ? `Order ${order.orderNumber}` : 'Order'} · ByteTech`; }, [order]);

  // Stripe can redirect back before its webhook arrives. Re-read the saved status a few times.
  useEffect(() => {
    if (!waiting || checks >= maxChecks) return undefined;
    const timer = setTimeout(() => { setChecks(value => value + 1); payment.reload(); }, 2000);
    return () => clearTimeout(timer);
  }, [waiting, checks, payment.reload]);

  async function pay() {
    setOpening(true);
    setProblem('');
    try {
      const session = await apiWrite('POST', '/orders/' + orderId + '/payment-session', {}, userId);
      window.location.assign(session.url);
    } catch (issue) {
      setProblem(issue.message);
      setOpening(false);
    }
  }
  if (payment.loading) return <p role="status">Loading order…</p>;
  if (payment.error) {
    return <Status title={[400, 404].includes(payment.error.status) ? 'Order not found' : 'Could not load this order'}>
      <p>{payment.error.message}</p><Link to="/orders">Back to your orders</Link>
    </Status>;
  }
  return <section className="panel payment-page">
    <div className="page-heading">
      <h1>Order {order.orderNumber}</h1>
      <OrderStatus status={order.status} />
    </div>
    {order.status === 'new' && !returned && <p>Your order is saved. Pay now to confirm it.</p>}
    {order.status === 'paid' && <p className="success" role="status">Thank you! Your payment was received and the order is confirmed.</p>}
    <p className="pay-total">{order.status === 'new' ? 'Total to pay' : 'Order total'}: <strong>{formatPrice(order.total)}</strong></p>
    {order.status === 'new' && (waiting
      ? <p role="status">Waiting for Stripe to confirm the payment…{' '}
        {checks >= maxChecks && <button type="button" onClick={() => { setChecks(0); payment.reload(); }}>Refresh status</button>}</p>
      : <button className="primary pay-button" onClick={pay} disabled={opening}>{opening ? 'Opening Stripe…' : 'Pay with Stripe (test)'}</button>)}
    {problem && <p className="error" role="alert">{problem}</p>}
    {details.data && <OrderDetails order={details.data.order} />}
    {details.error && <p className="error" role="alert">{details.error.message}</p>}
    <p className="page-links"><Link to="/orders">All your orders</Link> · <Link to="/">Continue shopping</Link></p>
  </section>;
}
