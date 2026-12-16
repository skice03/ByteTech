import { useState } from 'react';
import { apiWrite } from '../api.js';

const fields = [
  ['recipientName', 'Recipient name', 'name', 200], ['phone', 'Phone', 'tel', 32],
  ['addressLine', 'Street address', 'street-address', 255], ['city', 'City', 'address-level2', 100],
  ['region', 'County or region', 'address-level1', 100], ['postalCode', 'Postal code', 'postal-code', 20]
];

// Saves a delivery address for the signed-in account. Used on the account page and during checkout.
export default function AddressForm({ userId, onSaved, disabled = false, submitLabel = 'Save address' }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setSaving(true);
    setError('');
    try {
      const { address } = await apiWrite('POST', '/addresses', Object.fromEntries(new FormData(form)), userId);
      form.reset();
      onSaved(address);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  }
  return <>
    <form className="fields" method="post" onSubmit={save}>
      {fields.map(([name, label, autoComplete, maxLength]) => <label key={name}>{label}
        <input name={name} autoComplete={autoComplete} type={name === 'phone' ? 'tel' : 'text'}
          maxLength={maxLength} required />
      </label>)}
      <button className="primary" disabled={saving || disabled}>{submitLabel}</button>
    </form>
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

// Pass inline inside a <label> (radio choices), where an <address> block is not allowed.
export function AddressText({ address, inline = false }) {
  const Tag = inline ? 'span' : 'address';
  return <Tag className="address-text">
    <strong>{address.recipientName}</strong><br />{address.addressLine}<br />
    {address.city}, {address.region} {address.postalCode}<br />{address.phone}
  </Tag>;
}
