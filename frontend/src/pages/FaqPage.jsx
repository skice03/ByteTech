import { useEffect } from 'react';
import { Link } from 'react-router';

export default function FaqPage() {
  useEffect(() => {
    document.title = 'Frequently asked questions · ByteTech';
    window.scrollTo(0, 0);
  }, []);

  return (
    <section className="faq">
      <h1>Frequently asked questions</h1>
      <div className="panel">
        <details>
          <summary>Do I need an account to shop?</summary>
          <p>Anyone can browse and search the <Link to="/">catalog</Link>. <Link to="/login">Log in or create an account</Link> to
            add items to your cart, save addresses and place orders.</p>
        </details>
        <details>
          <summary>Does my cart reserve stock?</summary>
          <p>Your cart is saved when you log out, but other customers can still buy those items.
            When you place an order, we reserve the items for 24 hours while you arrange payment.</p>
        </details>
        <details>
          <summary>How much does delivery cost?</summary>
          <p>Standard delivery costs 12.00 RON and Express costs 20.00 RON. Choose a delivery method
            at checkout to see the full total before you place your order.</p>
        </details>
        <details>
          <summary>Where can I save a delivery address?</summary>
          <p>Add an address in <Link to="/account">Your account</Link> or during checkout.
            Changes to saved addresses only apply to future orders.</p>
        </details>
        <details>
          <summary>How do I pay for an order?</summary>
          <p>Choose <strong>Pay with Stripe</strong> after placing your order. This demo uses the Stripe sandbox.
            Use a sandbox card only. No real money is charged.</p>
        </details>
        <details>
          <summary>What if my payment is declined?</summary>
          <p>Retry in Stripe or open <Link to="/orders">Orders</Link> and choose <strong>Pay now</strong> on the
            unpaid order. You do not need to place a second order.</p>
        </details>
        <details>
          <summary>How can I check if my order has been delivered?</summary>
          <p>Open <Link to="/orders">Orders</Link> and select your order number. Once Stripe confirms payment,
            the status changes to Paid. The store updates it to Shipped and then Delivered.</p>
        </details>
      </div>
    </section>
  );
}
