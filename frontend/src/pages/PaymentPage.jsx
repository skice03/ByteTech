import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { apiWrite, formatPrice, useApi } from '../api.js';

export default function PaymentPage({ userId }) {
  const { orderId } = useParams();
  const [query] = useSearchParams();
  const { data, error, loading } = useApi('/orders/' + orderId + '/payment');
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState('');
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
  if (loading) return <p role="status">Loading order…</p>;
  if (error) return <p role="alert">{error.message}</p>;
  const { order } = data;
  return <section className="panel">
    <h1>Order {order.orderNumber}</h1>
    <p>Total: {formatPrice(order.total)}</p>
    <p>Order status: {order.status === 'new' ? 'Unpaid' : order.status}</p>
    {order.status === 'new' && (query.get('return') === 'success'
      ? <p role="status">Waiting for payment confirmation. <button onClick={() => window.location.reload()}>Refresh status</button></p>
      : <button className="primary" onClick={pay} disabled={opening}>Pay with Stripe (test)</button>)}
    {problem && <p role="alert">{problem}</p>}
    <p><Link to="/cart">Back to cart</Link></p>
  </section>;
}
