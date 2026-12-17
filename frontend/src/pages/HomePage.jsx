import { useEffect } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api.js';

function CategoryCard({ category }) {
  const { id, name, productCount, previewImage } = category;
  return (
    <li>
      <Link className="category-card" to={id ? `/categories/${id}` : '/products'}>
        {previewImage
          ? <img src={previewImage} alt="" width="800" height="600" />
          : <div className={id ? 'category-art' : 'category-art all-products'} aria-hidden="true">
              <svg viewBox="0 0 96 96" fill="currentColor">
                <rect x="6" y="6" width="38" height="38" rx="8" />
                <rect x="52" y="6" width="38" height="38" rx="8" fill="#fdba74" />
                <rect x="6" y="52" width="38" height="38" rx="8" />
                <rect x="52" y="52" width="38" height="38" rx="8" />
              </svg>
            </div>}
        <div className="category-info">
          <div>
            <h2>{name}</h2>
            <span className="muted">{productCount} {productCount === 1 ? 'product' : 'products'}</span>
          </div>
          <span className="category-arrow" aria-hidden="true">→</span>
        </div>
      </Link>
    </li>
  );
}

export default function HomePage() {
  const { data, error, reload } = useApi('/categories');
  useEffect(() => {
    document.title = 'Shop by category · ByteTech';
    window.scrollTo(0, 0);
  }, []);
  const categories = data?.categories ?? [];
  const total = categories.reduce((sum, item) => sum + item.productCount, 0);

  return <section className="home">
    <h1>Shop by category</h1>
    {error ? <p role="alert">{error.message} <button onClick={reload}>Try again</button></p>
      : !data ? <p role="status">Loading categories…</p>
      : <ul className="category-grid">
          <CategoryCard category={{ name: 'All products', productCount: total }} />
          {categories.map(category => <CategoryCard key={category.id} category={category} />)}
        </ul>}
  </section>;
}
