import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { apiWrite, useApi } from '../api.js';

export default function AdminCategoriesPage({ userId }) {
  const { data, error, loading, replaceData } = useApi('/admin/categories');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { document.title = 'Categories · Administration · ByteTech'; }, []);

  async function send(method, path, body, removeId) {
    setBusy(true);
    setProblem('');
    try {
      const result = await apiWrite(method, path, body, userId);
      const changedId = removeId ?? result.category.id;
      const categories = data.categories.filter(item => item.id !== changedId);
      if (result) categories.push(result.category);
      replaceData({ categories: categories.sort((a, b) => a.name.localeCompare(b.name)) });
      return true;
    } catch (failure) {
      setProblem(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function create(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (await send('POST', '/admin/categories', { name: form.elements.name.value })) form.reset();
  }
  async function rename(event, category) {
    event.preventDefault();
    if (await send('PATCH', `/admin/categories/${category.id}`, { name: event.currentTarget.elements.name.value })) setEditing(null);
  }
  function deleteCategory(category) {
    if (!window.confirm(`Permanently delete “${category.name}”? This cannot be undone.`)) return;
    return send('DELETE', `/admin/categories/${category.id}?permanent=true`, undefined, category.id);
  }
  function toggleVisibility(category) {
    const path = `/admin/categories/${category.id}`;
    if (category.isActive) return send('DELETE', path);
    return send('PATCH', path, { isActive: true });
  }

  return (
    <section aria-labelledby="admin-categories">
      <h2 id="admin-categories">Categories</h2>
      {loading && <p role="status">Loading categories…</p>}
      {error && <p className="error" role="alert">{error.message}</p>}
      {problem && <p className="error" role="alert">{problem}</p>}
      {data && <ul className="category-admin-list">
        {data.categories.map(category => <li key={category.id} className="panel">
          {editing === category.id
            ? <form className="inline-form" onSubmit={event => rename(event, category)}>
              <label>Name<input name="name" defaultValue={category.name} maxLength={100} required autoFocus /></label>
              <button className="primary" disabled={busy}>Save</button>
              <button type="button" onClick={() => setEditing(null)}>Cancel</button>
            </form>
            : <div className="category-row">
              <div>
                <strong>{category.name}</strong>{!category.isActive && <span className="muted"> · hidden</span>}<br />
                <Link className="small" to={`/admin/products?categoryId=${category.id}`}>
                  {category.productCount} {category.productCount === 1 ? 'product' : 'products'}</Link>
              </div>
              <div className="row-actions">
                <button type="button" disabled={busy} onClick={() => setEditing(category.id)}>Rename</button>
                <button type="button" disabled={busy} onClick={() => toggleVisibility(category)}>
                  {category.isActive ? 'Hide' : 'Show'}</button>
                <button type="button" className="danger" disabled={busy || category.productCount > 0}
                  onClick={() => deleteCategory(category)}>Delete</button>
              </div>
            </div>}
        </li>)}
      </ul>}
      <form className="panel inline-form" onSubmit={create}>
        <label>New category<input name="name" maxLength={100} required /></label>
        <button className="primary" disabled={busy || !data}>Add category</button>
      </form>
      <p className="muted small">Hiding a category removes it and its products from the store. To delete a category, first move or delete all its products.</p>
    </section>
  );
}
