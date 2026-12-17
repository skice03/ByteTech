import { useEffect } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useApi } from '../api.js';
import { catalogPath, filterKeys } from '../catalog.js';
import CatalogFilters from '../components/CatalogFilters.jsx';
import ProductCard from '../components/ProductCard.jsx';
import Pagination from '../components/Pagination.jsx';
import Status from '../components/Status.jsx';

export default function CatalogPage({ search = false }) {
  const categories = useApi('/categories');
  const [searchParams] = useSearchParams();
  const categoryId = useParams().categoryId ?? searchParams.get('categoryId');
  const term = search ? (searchParams.get('q') ?? '').trim() : '';
  const page = /^[1-9]\d*$/.test(searchParams.get('page') ?? '') ? Number(searchParams.get('page')) : 1;

  const query = new URLSearchParams();
  if (term) query.set('q', term);
  if (categoryId) query.set('categoryId', categoryId);
  for (const key of filterKeys) {
    if (searchParams.has(key)) query.set(key, searchParams.get(key));
  }
  if (page > 1) query.set('page', String(page));
  const endpoint = term ? '/products/search' : '/products';
  const products = useApi(`${endpoint}${query.size ? `?${query}` : ''}`);
  const category = categories.data?.categories.find(item => String(item.id) === categoryId);

  const basePath = catalogPath(term, categoryId, searchParams);
  const title = term ? `Results for “${term}”` : categoryId ? category?.name ?? 'Category' : 'All products';
  useEffect(() => { document.title = `${title} · ByteTech`; }, [title]);
  useEffect(() => { window.scrollTo(0, 0); }, [term, page]);

  if (products.error) {
    return (
      <Status title={categoryId && products.error.status === 404 ? 'Category not found' : 'Could not load products'}>
        <p>{products.error.message}</p>
        <Link to="/products">Back to all products</Link>
      </Status>
    );
  }

  const data = products.data;
  const pagination = data?.pagination;
  return (
    <section aria-busy={products.loading}>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link to="/">Shop by category</Link>
        {(categoryId || term) && <> <span aria-hidden="true">›</span> <Link to="/products">All products</Link></>}
      </nav>
      <div className="page-heading">
        <h1>{title}</h1>
        {pagination && <p className="muted" role="status">{pagination.totalItems} {pagination.totalItems === 1 ? 'product' : 'products'}</p>}
      </div>
      {categories.error && <p role="alert">Could not load categories. <button onClick={categories.reload}>Retry</button></p>}
      <CatalogFilters categories={categories.data?.categories ?? []} categoryId={categoryId} term={term} params={searchParams} />
      {!data && products.loading && <p className="muted">Loading products…</p>}
      {data && data.products.length === 0 && (
        <Status title={term && page === 1 ? 'No matching products' : 'No products here'}>
          {page > 1 ? <Link to={basePath}>Go to the first page</Link> : (
            <>
              <p>Try changing the filters or searching for another product.</p>
              <Link to="/products">Browse all products</Link>
            </>
          )}
        </Status>
      )}
      {data && data.products.length > 0 && (
        <>
          <ul className="product-grid">
            {data.products.map(product => <li key={product.id}><ProductCard product={product} /></li>)}
          </ul>
          <Pagination page={pagination.page} totalPages={pagination.totalPages} basePath={basePath} />
        </>
      )}
    </section>
  );
}
