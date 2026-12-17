import { useLocation, useMatch, useNavigate, useSearchParams } from 'react-router';
import { catalogPath } from '../catalog.js';

export default function ProductSearch() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const category = useMatch('/categories/:categoryId');
  const currentTerm = pathname === '/search' ? params.get('q') ?? '' : '';
  const filters = pathname === '/products' || pathname === '/search' || category ? params : null;

  function submit(event) {
    event.preventDefault();
    const input = event.currentTarget.elements.q;
    const term = input.value.trim();
    input.value = term;
    navigate(catalogPath(term, category?.params.categoryId ?? filters?.get('categoryId'), filters));
  }
  return (
    <form role="search" className="product-search" action="/search" onSubmit={submit}>
      <input key={currentTerm} type="search" name="q" aria-label="Search products by name"
        placeholder="Search products by name" defaultValue={currentTerm} maxLength={200} />
      <button type="submit">Search</button>
    </form>
  );
}
