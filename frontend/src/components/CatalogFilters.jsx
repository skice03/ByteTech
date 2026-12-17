import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { catalogPath, filterKeys } from '../catalog.js';

export default function CatalogFilters({ categories, categoryId, term, params }) {
  const navigate = useNavigate();
  const location = useLocation();
  const timer = useRef(null);
  const [draft, setDraft] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const count = filterKeys.filter(key => params.has(key)).length + (categoryId ? 1 : 0);

  // The URL is authoritative after pagination, a new search, or Back/Forward.
  useEffect(() => {
    setDraft(null);
    return () => clearTimeout(timer.current);
  }, [location]);

  const values = draft ?? {
    categoryId: categoryId ?? '',
    ...Object.fromEntries(filterKeys.map(key => [key, params.get(key) ?? '']))
  };

  function update(event) {
    clearTimeout(timer.current);
    const { name, value } = event.target;
    const next = { ...values, [name]: value };
    setDraft(next);
    if (priceError(next)) return;
    const filters = new URLSearchParams(next);
    for (const key of ['minPrice', 'maxPrice']) {
      if (next[key]) filters.set(key, next[key].replace(',', '.'));
    }
    const path = catalogPath(term, next.categoryId, filters);
    if (name === 'minPrice' || name === 'maxPrice') {
      timer.current = setTimeout(() => navigate(path), 350);
    } else {
      navigate(path);
    }
  }

  function reset() {
    clearTimeout(timer.current);
    setDraft(null);
    navigate(catalogPath(term));
  }

  const error = priceError(values);
  return <div className="catalog-tools">
    <button className="filter-toggle" type="button" aria-controls="catalog-filters"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      Filters &amp; sort{count > 0 && ` (${count})`}
      <span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    <div className="catalog-filters" id="catalog-filters" role="group" aria-label="Filter products">
      <label>Category
        <select name="categoryId" value={values.categoryId} onChange={update}>
          <option value="">All categories</option>
          {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label>Min (RON)<input inputMode="decimal" name="minPrice" placeholder="0.00"
        value={values.minPrice} onChange={update} /></label>
      <label>Max (RON)<input inputMode="decimal" name="maxPrice" placeholder="Any"
        value={values.maxPrice} onChange={update} /></label>
      <label>Availability
        <select name="availability" value={values.availability} onChange={update}>
          <option value="">All stock</option>
          <option value="in-stock">In stock</option>
          <option value="out-of-stock">Out of stock</option>
        </select>
      </label>
      <label>Sort by
        <select name="sort" value={values.sort} onChange={update}>
          <option value="">Default order</option>
          <option value="price-asc">Lowest price</option>
          <option value="price-desc">Highest price</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </label>
      <button type="button" className="reset-filters" onClick={reset}>Reset</button>
      {error && <span className="error" role="alert">{error}</span>}
    </div>
  </div>;
}

function priceError({ minPrice, maxPrice }) {
  const valid = value => !value || /^\d{1,8}([.,]\d{1,2})?$/.test(value);
  if (!valid(minPrice) || !valid(maxPrice)) return 'Enter a price from 0 to 99,999,999.99 RON with up to two decimals.';
  if (minPrice && maxPrice && Number(minPrice.replace(',', '.')) > Number(maxPrice.replace(',', '.'))) {
    return 'Minimum price cannot exceed maximum price.';
  }
  return '';
}
