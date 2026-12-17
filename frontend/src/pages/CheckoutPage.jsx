import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { addPrices, apiWrite, formatPrice, newCheckoutKey, useApi } from '../api.js';
import AddressForm, { AddressText } from '../components/AddressForm.jsx';

const steps = [['address', 'Address'], ['delivery', 'Delivery'], ['review', 'Review']];

function Steps({ current, reached, onSelect }) {
  return (
    <ol className="checkout-steps">
      <li><Link to="/cart">Cart</Link></li>
      {steps.map(([id, label], index) => <li key={id} aria-current={current === id ? 'step' : undefined}>
        {index <= reached && current !== id
          ? <button type="button" className="text-button" onClick={() => onSelect(id)}>{label}</button>
          : <span>{label}</span>}
      </li>)}
    </ol>
  );
}

export default function CheckoutPage({ userId }) {
  const navigate = useNavigate();
  const cart = useApi('/cart');
  const addresses = useApi('/addresses');
  const methods = useApi('/shipping-methods');
  const [step, setStep] = useState('address');
  const [reached, setReached] = useState(0);
  const [addressId, setAddressId] = useState(null);
  const [methodId, setMethodId] = useState(null);
  const [addingAddress, setAddingAddress] = useState(false);
  // Kept for the life of this page: resubmitting after a lost response returns the same order.
  const [checkoutKey] = useState(newCheckoutKey);
  const [placing, setPlacing] = useState(false);
  const [problem, setProblem] = useState('');
  const heading = useRef(null);
  useEffect(() => { document.title = 'Checkout · ByteTech'; }, []);
  useEffect(() => { heading.current?.focus(); }, [step]);

  const savedAddresses = addresses.data?.addresses ?? [];
  const shippingMethods = methods.data?.shippingMethods ?? [];
  const address = savedAddresses.find(item => item.id === addressId) ?? savedAddresses[0];
  const method = shippingMethods.find(item => item.id === methodId) ?? shippingMethods[0];
  const items = cart.data?.cart.items ?? [];

  function go(id) {
    setProblem('');
    setStep(id);
    setReached(value => Math.max(value, steps.findIndex(([name]) => name === id)));
  }
  async function placeOrder() {
    setPlacing(true);
    setProblem('');
    try {
      const { order } = await apiWrite('POST', '/checkout',
        { addressId: address.id, shippingMethodId: method.id, checkoutKey, cartVersion: cart.data.cartVersion,
          deliveryReview: { recipientName: address.recipientName, phone: address.phone, methodName: method.name, cost: method.cost }
        }, userId);
      navigate(`/orders/${order.id}/payment`, { replace: true });
    } catch (failure) {
      setProblem(failure.message);
      setPlacing(false);
      if (failure.status === 404 || failure.status === 409) {
        cart.reload();
        addresses.replaceData({ addresses: [] });
        addresses.reload();
        methods.reload();
        if (failure.status === 404) setAddressId(null);
        setStep('address');
        setReached(0);
      }
    }
  }

  const loadError = cart.error ?? addresses.error ?? methods.error;
  if (loadError) return <p className="error" role="alert">{loadError.message}</p>;
  if (cart.loading || addresses.loading || methods.loading) return <p role="status">Loading checkout…</p>;
  if (!items.length) {
    return <section className="panel">
      <h1>Checkout</h1>
      <p>Your cart is empty.</p>
      <Link to="/orders">View your orders</Link> · <Link to="/">Continue shopping</Link>
    </section>;
  }
  const unavailable = items.filter(item => !item.isAvailable);
  const title = steps.find(([id]) => id === step)[1];

  return (
    <section className="checkout">
      <h1>Checkout</h1>
      <Steps current={step} reached={reached} onSelect={go} />
      {unavailable.length > 0 && <p className="error panel" role="alert">
        {unavailable.map(item => item.name).join(', ')} {unavailable.length === 1 ? 'is' : 'are'} no longer available
        in that quantity. <Link to="/cart">Update your cart</Link> before placing the order.
      </p>}
      <div className="checkout-layout">
        <section className="panel" aria-labelledby="checkout-step">
          <h2 id="checkout-step" ref={heading} tabIndex={-1}>{title}</h2>

          {step === 'address' && <>
            {savedAddresses.length > 0 && !addingAddress && <fieldset className="choices">
              <legend>Deliver to</legend>
              {savedAddresses.map(item => <label key={item.id} className="choice">
                <input type="radio" name="address" checked={address?.id === item.id} onChange={() => setAddressId(item.id)} />
                <AddressText address={item} inline />
              </label>)}
            </fieldset>}
            {savedAddresses.length === 0 && !addingAddress && <p>Add a delivery address to continue.</p>}
            {addingAddress || savedAddresses.length === 0
              ? <>
                <AddressForm userId={userId} submitLabel="Save and use this address" onSaved={saved => {
                  addresses.replaceData({ addresses: [...savedAddresses.filter(item => item.id !== saved.id), saved] });
                  setAddressId(saved.id);
                  setAddingAddress(false);
                }} />
                {savedAddresses.length > 0 && <button type="button" className="text-button" onClick={() => setAddingAddress(false)}>
                  Use a saved address</button>}
              </>
              : <button type="button" className="text-button" onClick={() => { setReached(0); setAddingAddress(true); }}>Add a new address</button>}
            <div className="step-actions">
              <Link to="/cart">Back to cart</Link>
              <button className="primary" disabled={!address || addingAddress} onClick={() => go('delivery')}>Continue to delivery</button>
            </div>
          </>}

          {step === 'delivery' && <>
            <fieldset className="choices">
              <legend>Delivery method</legend>
              {shippingMethods.map(item => <label key={item.id} className="choice">
                <input type="radio" name="delivery" checked={method?.id === item.id} onChange={() => setMethodId(item.id)} />
                <span className="choice-text"><strong>{item.name}</strong></span>
                <span className="choice-price">{formatPrice(item.cost)}</span>
              </label>)}
            </fieldset>
            {!shippingMethods.length && <p className="error">No delivery methods are available right now.</p>}
            <div className="step-actions">
              <button type="button" onClick={() => go('address')}>Back</button>
              <button className="primary" disabled={!method} onClick={() => go('review')}>Review order</button>
            </div>
          </>}

          {step === 'review' && <>
            <ul className="order-lines">
              {items.map(item => <li key={item.productId}>
                <span className="order-line-name">{item.name}
                  <span className="muted"> · {item.quantity} × {formatPrice(item.unitPrice)}</span></span>
                <strong>{formatPrice(item.lineTotal)}</strong>
              </li>)}
            </ul>
            <div className="order-columns">
              <div><h3>Deliver to</h3><AddressText address={address} />
                <button type="button" className="text-button" onClick={() => go('address')}>Change</button></div>
              <div><h3>Delivery</h3><p>{method.name} · {formatPrice(method.cost)}</p>
                <button type="button" className="text-button" onClick={() => go('delivery')}>Change</button></div>
            </div>
            <div className="step-actions">
              <button type="button" onClick={() => go('delivery')}>Back</button>
              <button className="primary" disabled={placing || unavailable.length > 0} onClick={placeOrder}>
                {placing ? 'Placing order…' : 'Place order'}</button>
            </div>
            <p className="muted small">After placing the order you can pay securely with Stripe.
              Your items are held for 24 hours while the order awaits payment.</p>
          </>}
          {problem && <p className="error" role="alert">{problem}</p>}
        </section>

        <aside className="panel summary" aria-label="Order summary">
          <h2>Summary</h2>
          <dl className="totals">
            <div><dt>Products ({cart.data.cart.itemCount})</dt><dd>{formatPrice(cart.data.cart.total)}</dd></div>
            <div><dt>Delivery{method && step !== 'address' ? ` (${method.name})` : ''}</dt>
              <dd>{method && step !== 'address' ? formatPrice(method.cost) : 'Next step'}</dd></div>
            <div className="grand-total"><dt>Total</dt>
              <dd aria-live="polite">{formatPrice(addPrices(cart.data.cart.total, method && step !== 'address' ? method.cost : '0'))}</dd></div>
          </dl>
        </aside>
      </div>
    </section>
  );
}
