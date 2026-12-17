import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { apiUpload, apiWrite, useApi } from '../api.js';
import Status from '../components/Status.jsx';

const maxImageBytes = 2 * 1024 * 1024;

function readForm(form) {
  const data = new FormData(form);
  return {
    name: data.get('name'), categoryId: Number(data.get('categoryId')), price: data.get('price').trim(),
    stockQuantity: Number(data.get('stockQuantity')), description: data.get('description'), isActive: data.get('isActive') === 'on'
  };
}

function Images({ product, userId, onChange }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function run(action) {
    setBusy(true);
    setProblem('');
    try {
      onChange((await action()).product);
      return true;
    } catch (failure) {
      setProblem(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.image.files[0];
    if (!file) return setProblem('Choose an image file.');
    if (file.size > maxImageBytes) return setProblem('Images must be 2 MB or smaller.');
    if (await run(() => apiUpload(`/admin/products/${product.id}/images`, new FormData(form), userId))) form.reset();
  }
  return (
    <section className="panel">
      <h2>Images</h2>
      {product.images.length === 0 && <p className="muted">No images yet. The catalog shows a placeholder.</p>}
      <ul className="image-grid">
        {product.images.map((image, index) => <li key={image.id}>
          <img src={image.url} alt={image.altText} />
          {index === 0 ? <span className="badge">Main image</span>
            : <button type="button" disabled={busy}
              onClick={() => run(() => apiWrite('POST', `/admin/products/${product.id}/images/${image.id}/primary`, {}, userId))}>
              Make main</button>}
          <button type="button" className="danger" disabled={busy}
            onClick={() => run(() => apiWrite('DELETE', `/admin/products/${product.id}/images/${image.id}`, undefined, userId))}>
            Remove</button>
        </li>)}
      </ul>
      <form className="fields" onSubmit={upload}>
        <label>Image file<input name="image" type="file" accept="image/png,image/jpeg,image/webp" required /></label>
        <small>PNG, JPEG or WebP, up to 2 MB.</small>
        <label>Description for screen readers<input name="altText" maxLength={255} placeholder={`Photo of ${product.name}`} /></label>
        <button className="primary" disabled={busy}>{busy ? 'Working…' : 'Upload image'}</button>
      </form>
      {problem && <p className="error" role="alert">{problem}</p>}
    </section>
  );
}

export default function AdminProductPage({ userId }) {
  const { productId } = useParams();
  const navigate = useNavigate();
  const creating = !productId;
  const loaded = useApi(creating ? null : `/admin/products/${productId}`);
  const categories = useApi('/admin/categories');
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const product = loaded.data?.product;
  useEffect(() => {
    document.title = `${creating ? 'New product' : product?.name ?? 'Product'} · Administration · ByteTech`;
  }, [creating, product]);

  async function deleteProduct() {
    if (!window.confirm(`Permanently delete “${product.name}”, its images and its entries in shopping carts? This cannot be undone.`)) return;
    setSaving(true);
    setProblem('');
    setNotice('');
    try {
      await apiWrite('DELETE', `/admin/products/${productId}?permanent=true`, undefined, userId);
      navigate('/admin/products', { replace: true });
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setSaving(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    const values = readForm(event.currentTarget);
    // Send only what changed, so an unrelated edit never re-checks stock against reservations.
    const changes = creating ? values : Object.fromEntries(Object.entries(values).filter(([key, value]) =>
      value !== (key === 'categoryId' ? product.category.id : product[key])));
    if (!creating && !Object.keys(changes).length) { setNotice('No changes to save.'); return; }
    setSaving(true);
    setProblem('');
    setNotice('');
    try {
      const path = creating ? '/admin/products' : `/admin/products/${productId}`;
      // Keep simultaneous edits and visibility changes in one transaction.
      const hideOnly = changes.isActive === false && Object.keys(changes).length === 1;
      const result = hideOnly
        ? await apiWrite('DELETE', path, undefined, userId)
        : await apiWrite(creating ? 'POST' : 'PATCH', path, changes, userId);
      if (creating) navigate(`/admin/products/${result.product.id}`, { replace: true, state: { created: true } });
      else { loaded.replaceData(result); setNotice('Product saved.'); }
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setSaving(false);
    }
  }

  if (loaded.error) {
    return <Status title={[400, 404].includes(loaded.error.status) ? 'Product not found' : 'Could not load this product'}>
      <p>{loaded.error.message}</p><Link to="/admin/products">Back to products</Link>
    </Status>;
  }
  if ((!creating && !product) || categories.loading) return <p role="status">Loading…</p>;
  if (categories.error) return <p className="error" role="alert">{categories.error.message}</p>;
  return (
    <div className="admin-product">
      <nav className="breadcrumbs" aria-label="Breadcrumb"><Link to="/admin/products">Products</Link></nav>
      <section className="panel">
        <h2>{creating ? 'New product' : 'Edit product'}</h2>
        {!creating && <p className="muted small">
          {product.reservedQuantity} reserved by open orders · {product.availableQuantity} available to customers ·{' '}
          {product.isActive && product.category.isActive ? <Link to={`/products/${product.id}`}>View in store</Link> : 'Hidden from the store'}
        </p>}
        <form className="fields" onSubmit={save} key={product?.id ?? 'new'}>
          <label>Name<input name="name" required maxLength={200} defaultValue={product?.name} /></label>
          <label>Category
            <select name="categoryId" required defaultValue={product?.category.id ?? ''}>
              <option value="" disabled>Choose a category</option>
              {categories.data.categories.map(category => <option key={category.id} value={category.id}>
                {category.name}{category.isActive ? '' : ' (hidden)'}</option>)}
            </select>
          </label>
          <div className="field-row">
            <label>Price (RON)<input name="price" required inputMode="decimal" pattern="\d{1,8}(\.\d{1,2})?"
              title="A price such as 199.99" defaultValue={product?.price} /></label>
            <label>Stock on hand<input name="stockQuantity" type="number" required min={product?.reservedQuantity ?? 0}
              max="1000000" step="1" defaultValue={product?.stockQuantity ?? 0} /></label>
          </div>
          <label>Description<textarea name="description" required maxLength={5000} rows={5} defaultValue={product?.description} /></label>
          <label className="checkbox"><input name="isActive" type="checkbox" defaultChecked={product?.isActive ?? true} /> Visible in the store</label>
          <button className="primary" disabled={saving}>{saving ? 'Saving…' : creating ? 'Create product' : 'Save changes'}</button>
        </form>
        {!creating && <button type="button" className="danger" disabled={saving} onClick={deleteProduct}>Delete product</button>}
        {notice && <p className="success" role="status">{notice}</p>}
        {problem && <p className="error" role="alert">{problem}</p>}
      </section>
      {!creating && <Images product={product} userId={userId} onChange={next => loaded.replaceData({ product: next })} />}
    </div>
  );
}
