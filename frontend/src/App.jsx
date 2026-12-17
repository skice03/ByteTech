import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { apiRequest, apiWrite, useApi } from './api.js';
import { filterKeys } from './catalog.js';
import HomePage from './pages/HomePage.jsx';
import Reviews from './components/Reviews.jsx';
import ProductSearch from './components/ProductSearch.jsx';
import ThemeToggle from './components/ThemeToggle.jsx';
import FaqPage from './pages/FaqPage.jsx';
import AccountPage from './pages/AccountPage.jsx';
import CartPage from './pages/CartPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import CatalogPage from './pages/CatalogPage.jsx';
import ProductPage from './pages/ProductPage.jsx';
import PaymentPage from './pages/PaymentPage.jsx';
import CheckoutPage from './pages/CheckoutPage.jsx';
import OrdersPage from './pages/OrdersPage.jsx';
import OrderPage from './pages/OrderPage.jsx';
import AdminLayout from './admin/AdminLayout.jsx';
import AdminOrdersPage from './admin/AdminOrdersPage.jsx';
import AdminOrderPage from './admin/AdminOrderPage.jsx';
import AdminProductsPage from './admin/AdminProductsPage.jsx';
import AdminProductPage from './admin/AdminProductPage.jsx';
import AdminCategoriesPage from './admin/AdminCategoriesPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function Storefront() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  // Keep catalog links shared before the category home page was introduced.
  if (['page', 'categoryId', ...filterKeys].some(key => params.has(key))) {
    return <Navigate replace to={`/products${search}`} />;
  }
  return <HomePage />;
}

function SignedIn({ user, children }) {
  const location = useLocation();
  if (user === undefined) return <p role="status">Checking your session…</p>;
  const paymentReturn = location.pathname.endsWith('/payment') && new URLSearchParams(location.search).get('return') === 'success';
  const from = location.pathname + (paymentReturn ? '?return=success' : '');
  return user ? children : <Navigate to="/login" replace state={{ from }} />;
}

export default function App() {
  const [user, setUser] = useState(undefined);
  const [accountError, setAccountError] = useState('');
  const [loggingOut, setLoggingOut] = useState(false);
  const sessionChannel = useRef(null);
  useEffect(() => {
    const controller = new AbortController();
    const channel = new BroadcastChannel('bytetech-session');
    sessionChannel.current = channel;
    const reload = () => window.location.reload();
    const restore = event => { if (event.persisted) reload(); };
    channel.onmessage = reload;
    window.addEventListener('pageshow', restore);
    window.addEventListener('bytetech-session-changed', reload);
    const expire = () => setUser(null);
    window.addEventListener('bytetech-session-expired', expire);
    apiRequest('/users/me', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setUser(result.user); })
      .catch(error => {
        if (controller.signal.aborted) return;
        setUser(null);
        if (error.status !== 401) setAccountError(error.message);
      });
    return () => {
      controller.abort();
      channel.close();
      sessionChannel.current = null;
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('bytetech-session-changed', reload);
      window.removeEventListener('bytetech-session-expired', expire);
    };
  }, []);

  async function logout() {
    setLoggingOut(true);
    setAccountError('');
    try {
      await apiWrite('POST', '/auth/logout', {}, user.id);
      sessionChannel.current?.postMessage('changed');
      setUser(null);
    } catch (error) {
      if (error.status === 401) setUser(null);
      else setAccountError(error.message);
    } finally {
      setLoggingOut(false);
    }
  }
  function login(account) {
    sessionChannel.current?.postMessage('changed');
    setAccountError('');
    setUser(account);
  }
  return (
    <>
      <header className="site-header">
        <div className="container header-row">
          <Link to="/" className="logo">Byte<span>Tech</span></Link>
          <ProductSearch />
          <nav className="account-nav" aria-label="Shopping and account">
            <NavLink to="/cart">Cart</NavLink>
            {user ? <>
              <NavLink to="/orders">Orders</NavLink>
              <NavLink to="/account">Your account</NavLink>
              {/* A full page load lets the storefront server check admin access before serving /admin. */}
              {user.role === 'admin' && <NavLink to="/admin" reloadDocument>Admin</NavLink>}
              <button type="button" disabled={loggingOut} onClick={logout}>Log out</button>
            </> : <NavLink to="/login">Log in</NavLink>}
          </nav>
          <ThemeToggle />
        </div>
        {accountError && <p className="container" role="alert">{accountError}</p>}
      </header>
      <main className="container">
        <Routes>
          <Route path="/" element={<Storefront />} />
          <Route path="/products" element={<CatalogPage />} />
          <Route path="/faq" element={<FaqPage />} />
          <Route path="/search" element={<CatalogPage search />} />
          <Route path="/login" element={<LoginPage user={user} onLogin={login} />} />
          <Route path="/account" element={<SignedIn user={user}><AccountPage key={user?.id} user={user} /></SignedIn>} />
          <Route path="/cart" element={<SignedIn user={user}><CartPage key={user?.id} userId={user?.id} /></SignedIn>} />
          <Route path="/categories/:categoryId" element={<CatalogPage />} />
          <Route path="/products/:productId" element={<ProductPage user={user} />} />
          <Route path="/checkout" element={<SignedIn user={user}><CheckoutPage key={user?.id} userId={user?.id} /></SignedIn>} />
          <Route path="/orders" element={<SignedIn user={user}><OrdersPage key={user?.id} /></SignedIn>} />
          <Route path="/orders/:orderId" element={<SignedIn user={user}><OrderPage key={user?.id} /></SignedIn>} />
          <Route path="/orders/:orderId/payment" element={<SignedIn user={user}><PaymentPage key={user?.id} userId={user?.id} /></SignedIn>} />
          <Route path="/admin" element={<AdminLayout user={user} />}>
            <Route index element={<AdminOrdersPage />} />
            <Route path="orders/:orderId" element={<AdminOrderPage userId={user?.id} />} />
            <Route path="products" element={<AdminProductsPage />} />
            <Route path="products/new" element={<AdminProductPage userId={user?.id} />} />
            <Route path="products/:productId" element={<AdminProductPage userId={user?.id} />} />
            <Route path="reviews" element={<Reviews moderator={user} />} />
            <Route path="categories" element={<AdminCategoriesPage userId={user?.id} />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </main>
      <footer className="site-footer">
        <div className="container footer-row">
          <p><strong>ByteTech</strong> is an online store for computers, components, peripherals and software licenses.</p>
          <Link to="/faq">FAQ</Link>
        </div>
      </footer>
    </>
  );
}
