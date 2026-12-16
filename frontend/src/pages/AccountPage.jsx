import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useApi } from '../api.js';
import AddressForm, { AddressText } from '../components/AddressForm.jsx';

export default function AccountPage({ user }) {
  const addresses = useApi('/addresses');
  const [feedback, setFeedback] = useState('');
  useEffect(() => { document.title = 'Your account · ByteTech'; }, []);

  function saved(address) {
    const others = addresses.data.addresses.filter(item => item.id !== address.id);
    addresses.replaceData({ addresses: [...others, address] });
    setFeedback('Delivery address saved.');
  }
  return (
    <section>
      <div className="page-heading"><h1>Your account</h1><span>{user.firstName} {user.lastName} · {user.email}</span></div>
      <p><Link to="/orders">View your orders</Link></p>
      <div className="account-layout">
        <section className="panel">
          <h2>Saved delivery addresses</h2>
          {addresses.loading && <p role="status">Loading addresses…</p>}
          {addresses.error && <p role="alert">{addresses.error.message}</p>}
          {addresses.data?.addresses.length === 0 && <p>You have no saved addresses yet.</p>}
          {addresses.data?.addresses.map(address => <AddressText key={address.id} address={address} />)}
        </section>
        <section className="panel">
          <h2>Add a delivery address</h2>
          <AddressForm userId={user.id} disabled={!addresses.data} onSaved={saved} />
          {feedback && <p role="status">{feedback}</p>}
        </section>
      </div>
    </section>
  );
}
