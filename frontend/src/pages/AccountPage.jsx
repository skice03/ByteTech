import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { apiWrite, useApi } from '../api.js';
import AddressForm, { AddressText } from '../components/AddressForm.jsx';
import Reviews from '../components/Reviews.jsx';

export default function AccountPage({ user }) {
  const addresses = useApi('/addresses');
  const [feedback, setFeedback] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { document.title = 'Your account · ByteTech'; }, []);

  function saved() {
    addresses.reload();
    setProblem('');
    setFeedback('Delivery address saved.');
  }
  async function removeAddress(address) {
    if (!window.confirm(`Delete ${address.addressLine}, ${address.city} from your saved addresses? Existing orders will keep their delivery details.`)) return;
    setDeleting(true);
    setProblem('');
    setFeedback('');
    try {
      await apiWrite('DELETE', `/addresses/${address.id}`, undefined, user.id);
      addresses.reload();
      setFeedback('Saved address deleted.');
    } catch (error) {
      if (error.status === 404) addresses.reload();
      setProblem(error.message);
    } finally { setDeleting(false); }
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
          {addresses.data?.addresses.map(address => <div key={address.id} className="saved-address">
            <AddressText address={address} />
            <button type="button" className="danger" disabled={deleting} onClick={() => removeAddress(address)}>
              Delete address
            </button>
          </div>)}
          {problem && <p className="error" role="alert">{problem}</p>}
          {feedback && <p className="success" role="status">{feedback}</p>}
        </section>
        <section className="panel">
          <h2>Add a delivery address</h2>
          <AddressForm userId={user.id} disabled={!addresses.data || deleting} onSaved={saved} />
        </section>
      </div>
      <Reviews user={user} />
    </section>
  );
}
