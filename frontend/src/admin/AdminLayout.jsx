import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useApi } from '../api.js';
import Status from '../components/Status.jsx';

// The storefront server checks /admin on a full page load. Client-side navigation is checked here,
// and every admin API call is authorised again by the backend.
export default function AdminLayout({ user }) {
  const { pathname } = useLocation();
  const session = useApi(user ? '/admin/session' : null);
  const firstPath = useRef(pathname);
  const { reload } = session;
  useEffect(() => {
    if (pathname !== firstPath.current) reload();
  }, [pathname, reload]);

  if (user === undefined || (user && session.loading)) return <p role="status">Checking administrator access…</p>;
  if (!user) {
    return <Status title="Login required">
      <p>Log in with an administrator account to open the administration area.</p>
      <Link to="/login">Log in</Link>
    </Status>;
  }
  if (session.error) {
    return <Status title={session.error.status === 403 ? 'Administrator access required' : 'Could not verify access'}>
      <p>{session.error.message}</p>
      <Link to="/">Back to the store</Link>
    </Status>;
  }
  return (
    <section className="admin">
      <div className="page-heading">
        <h1>Administration</h1>
        <span className="muted">{session.data.user.email}</span>
      </div>
      <nav className="admin-nav" aria-label="Administration">
        <NavLink to="/admin" end>Orders</NavLink>
        <NavLink to="/admin/products">Products</NavLink>
        <NavLink to="/admin/categories">Categories</NavLink>
        <NavLink to="/admin/reviews">Reviews</NavLink>
      </nav>
      <Outlet />
    </section>
  );
}
