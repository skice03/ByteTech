export const filterKeys = ['minPrice', 'maxPrice', 'availability', 'sort'];

// Category pages use a path segment. A search keeps the category in its query string.
export function catalogPath(term, categoryId, filters) {
  const params = new URLSearchParams();
  if (term) params.set('q', term);
  if (term && categoryId) params.set('categoryId', categoryId);
  for (const key of filterKeys) {
    const value = filters?.get(key);
    if (value) params.set(key, value);
  }
  const path = term ? '/search' : categoryId ? `/categories/${categoryId}` : '/products';
  return params.size ? `${path}?${params}` : path;
}
