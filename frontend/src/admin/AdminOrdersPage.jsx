import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate, formatPrice, useApi } from '../api.js';
import { OrderStatus, statusLabels } from '../components/OrderDetails.jsx';
import Pagination from '../components/Pagination.jsx';

export default function AdminOrdersPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const status = statusLabels[params.get('status')] ? params.get('status') : '';
  const page = /^[1-9]\d*$/.test(params.get('page') ?? '') ? params.get('page') : '1';
  const query = new URLSearchParams({ ...(status ? { status } : {}), ...(page !== '1' ? { page } : {}) });
  const { data, error, loading } = useApi(`/admin/orders${query.size ? `?${query}` : ''}`);
  useEffect(() => { document.title = 'Orders · Administration · ByteTech'; }, []);

  return (
    <section aria-labelledby="admin-orders">
      <div className="toolbar">
        <h2 id="admin-orders">Orders</h2>
        <label>Status
          <select value={status} onChange={event => navigate(event.target.value ? `/admin?status=${event.target.value}` : '/admin')}>
            <option value="">All orders</option>
            {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {loading && <p role="status">Loading orders…</p>}
      {error && <p className="error" role="alert">{error.message}</p>}
      {data?.orders.length === 0 && <p className="panel">No orders{status ? ` with status “${statusLabels[status]}”` : ''}.</p>}
      {data?.orders.length > 0 && <>
        <table className="admin-table">
          <thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
          <tbody>
            {data.orders.map(order => <tr key={order.id}>
              <td data-label="Order"><div><Link to={`/admin/orders/${order.id}`}>{order.orderNumber}</Link></div></td>
              <td data-label="Date"><div>{formatDate(order.createdAt)}</div></td>
              <td data-label="Customer"><div>{order.customer.firstName} {order.customer.lastName}<br /><span className="muted small">{order.customer.email}</span></div></td>
              <td data-label="Items"><div>{order.itemCount}</div></td>
              <td data-label="Total"><div>{formatPrice(order.total)}</div></td>
              <td data-label="Status"><div><OrderStatus status={order.status} /></div></td>
            </tr>)}
          </tbody>
        </table>
        <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages}
          basePath={status ? `/admin?status=${status}` : '/admin'} />
      </>}
    </section>
  );
}
