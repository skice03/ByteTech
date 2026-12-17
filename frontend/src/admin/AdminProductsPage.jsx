import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatPrice, useApi } from '../api.js';
import Pagination from '../components/Pagination.jsx';

export default function AdminProductsPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const q = (params.get('q') ?? '').trim();
  const categoryId = /^[1-9]\d*$/.test(params.get('categoryId') ?? '') ? params.get('categoryId') : '';
  const page = /^[1-9]\d*$/.test(params.get('page') ?? '') ? params.get('page') : '1';
  const filters = new URLSearchParams({ ...(q ? { q } : {}), ...(categoryId ? { categoryId } : {}) });
  const query = new URLSearchParams(filters);
  if (page !== '1') query.set('page', page);
  const { data, error, loading } = useApi(`/admin/products${query.size ? `?${query}` : ''}`);
  const categories = useApi('/admin/categories');
  useEffect(() => { document.title = 'Products · Administration · ByteTech'; }, []);

  function filter(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = new URLSearchParams();
    if (form.get('q').trim()) next.set('q', form.get('q').trim());
    if (form.get('categoryId')) next.set('categoryId', form.get('categoryId'));
    navigate(`/admin/products${next.size ? `?${next}` : ''}`);
  }

  return (
    <section aria-labelledby="admin-products">
      <div className="toolbar">
        <h2 id="admin-products">Products</h2>
        <Link className="primary button-link" to="/admin/products/new">New product</Link>
      </div>
      <form className="filters" onSubmit={filter} key={`${q}|${categoryId}`}>
        <label>Name<input name="q" type="search" defaultValue={q} maxLength={200} /></label>
        <label>Category
          <select key={categories.loading} name="categoryId" defaultValue={categoryId} disabled={categories.loading}>
            <option value="">All categories</option>
            {categories.data?.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <button>Filter</button>
      </form>
      {loading && <p role="status">Loading products…</p>}
      {error && <p className="error" role="alert">{error.message}</p>}
      {data?.products.length === 0 && <p className="panel">No products match these filters.</p>}
      {data?.products.length > 0 && <>
        <table className="admin-table">
          <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th></tr></thead>
          <tbody>
            {data.products.map(product => <tr key={product.id}>
              <td data-label="Product"><div>
                <span className="product-cell">
                  {product.imageUrl ? <img src={product.imageUrl} alt="" width="48" height="36" /> : <span className="thumb placeholder" />}
                  <Link to={`/admin/products/${product.id}`}>{product.name}</Link>
                </span>
              </div></td>
              <td data-label="Category"><div>{product.category.name}{!product.category.isActive && <span className="muted"> (hidden)</span>}</div></td>
              <td data-label="Price"><div>{formatPrice(product.price)}</div></td>
              <td data-label="Stock"><div>{product.stockQuantity} on hand
                {product.reservedQuantity > 0 && <><br /><span className="muted small">{product.reservedQuantity} reserved · {product.availableQuantity} available</span></>}
              </div></td>
              <td data-label="Status"><div>{product.isActive && product.category.isActive ? 'Visible' : <span className="muted">Hidden</span>}</div></td>
            </tr>)}
          </tbody>
        </table>
        <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages}
          basePath={`/admin/products${filters.size ? `?${filters}` : ''}`} />
      </>}
    </section>
  );
}
