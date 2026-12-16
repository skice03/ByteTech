import { useCallback, useEffect, useState } from 'react';

// Override with VITE_API_URL in frontend/.env.local if the API runs elsewhere.
export const apiBase = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest(path, options = {}) {
  let response;
  try {
    response = await fetch(`${apiBase}${path}`, { ...options, credentials: 'include' });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError(0, 'Cannot reach the ByteTech API. Check that the backend is running.');
  }
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && path !== '/users/me') {
      window.dispatchEvent(new Event('bytetech-session-expired'));
    }
    const details = body.fields ? Object.values(body.fields).join(' ') : '';
    throw new ApiError(response.status, [body.error ?? `Request failed (${response.status}).`, details].filter(Boolean).join(' '));
  }
  return body;
}

export async function apiWrite(method, path, data, expectedUserId = null) {
  const { csrfToken, userId } = await apiRequest('/auth/csrf');
  // Cookies are shared by tabs. A form opened by one customer must not submit as another.
  if (userId !== expectedUserId) {
    window.dispatchEvent(new Event('bytetech-session-changed'));
    throw new ApiError(409, 'Your sign-in changed. Review the page before trying again.');
  }
  return apiRequest(path, {
    method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(data)
  });
}

// Multipart upload (admin product images). The browser sets the multipart boundary itself.
export async function apiUpload(path, formData, expectedUserId) {
  const { csrfToken, userId } = await apiRequest('/auth/csrf');
  if (userId !== expectedUserId) {
    window.dispatchEvent(new Event('bytetech-session-changed'));
    throw new ApiError(409, 'Your sign-in changed. Review the page before trying again.');
  }
  return apiRequest(path, { method: 'POST', headers: { 'X-CSRF-Token': csrfToken }, body: formData });
}

// One key per checkout attempt lets the server recognise a repeated submission.
// crypto.randomUUID needs a secure context, so fall back to getRandomValues (e.g. a phone on the LAN over http).
export function newCheckoutKey() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function useApi(path) {
  const [state, setState] = useState(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    apiRequest(path, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setState({ path, data, error: null }); })
      .catch(error => { if (!controller.signal.aborted) setState({ path, data: null, error }); });
    return () => controller.abort();
  }, [path, version]);
  const current = state?.path === path ? state : null;
  const reload = useCallback(() => setVersion(value => value + 1), []);
  return {
    data: current?.data, error: current?.error, loading: Boolean(path && !current),
    replaceData: data => setState({ path, data, error: null }),
    // Fetch again while keeping the current data on screen.
    reload
  };
}

const priceFormat = new Intl.NumberFormat('ro-RO', { style: 'currency', currency: 'RON' });
// The API sends exact two-decimal strings; Number() is only used for display formatting.
export const formatPrice = price => priceFormat.format(Number(price));

// Adds two-decimal RON strings exactly, in whole bani, for display before the server confirms the total.
export function addPrices(...prices) {
  const bani = prices.reduce((sum, price) => sum + Math.round(Number(price) * 100), 0);
  return (bani / 100).toFixed(2);
}

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
export const formatDate = value => dateFormat.format(new Date(value));
