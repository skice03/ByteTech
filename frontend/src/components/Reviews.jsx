import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { apiWrite, formatDate, useApi } from '../api.js';

export function Rating({ product }) {
  const count = product.reviewCount;
  if (!count) return <span className="small muted">No reviews yet</span>;
  return <span className="rating"><span className="star" aria-hidden="true">★</span> {product.averageRating.toFixed(1)} / 5
    <span className="muted"> · {count} {count === 1 ? 'review' : 'reviews'}</span>
  </span>;
}

function ReviewForm({ productId, userId, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setProblem('');
    try {
      await apiWrite('POST', `/products/${productId}/reviews`, {
        rating: Number(form.get('rating')), comment: form.get('comment')
      }, userId);
      onSaved();
    } catch (error) {
      setProblem(error.message);
    } finally { setBusy(false); }
  }
  return <form className="review-form" onSubmit={submit}>
    <fieldset>
      <legend>Rate your purchase</legend>
      <div className="stars">
        {[1, 2, 3, 4, 5].map(value => <label key={value}>
          <input type="radio" name="rating" value={value} required aria-label={value === 1 ? '1 star' : `${value} stars`} />
          <span aria-hidden="true">★</span>
        </label>)}
      </div>
    </fieldset>
    <label>Review (optional)
      <textarea name="comment" rows="3" maxLength="1000" placeholder="What did you like or dislike?" />
    </label>
    <p className="muted small">Your first name and last initial will appear with your rating.</p>
    <button className="primary" disabled={busy}>Post review</button>
    {problem && <p className="error" role="alert">{problem}</p>}
  </form>;
}

function Review({ review, moderator, owner, onChange }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  async function updateReview(remove) {
    if (remove && !window.confirm('Permanently delete this review and its rating?')) return;
    setBusy(true);
    setProblem('');
    try {
      const base = moderator ? '/admin/reviews' : '/users/me/reviews';
      await apiWrite(remove ? 'DELETE' : 'PATCH', `${base}/${review.id}`,
        remove ? undefined : { isHidden: !review.isHidden }, (moderator ?? owner).id);
      onChange(remove);
    } catch (error) {
      setProblem(error.message);
    } finally { setBusy(false); }
  }
  return <li className="review">
    {review.productName && <h3>
      {moderator ? <Link to={`/admin/products/${review.productId}`}>{review.productName}</Link> : review.productName}
      {review.isHidden && <span className="muted"> · Hidden</span>}</h3>}
    <div className="review-meta">
      <strong>{review.author}</strong>
      <span className="star" role="img" aria-label={`${review.rating} out of 5 stars`}>
        {'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}
      </span>
      <span className="muted small">{formatDate(review.createdAt)}</span>
    </div>
    {review.comment && <p>{review.comment}</p>}
    {(moderator || owner) && <div className="admin-actions">
      {moderator && <button disabled={busy} onClick={() => updateReview(false)}>{review.isHidden ? 'Restore review' : 'Hide review'}</button>}
      <button className="danger" disabled={busy} onClick={() => updateReview(true)}>Delete review</button>
      {problem && <span className="error" role="alert">{problem}</span>}
    </div>}
  </li>;
}

export default function Reviews({ product, user, moderator, onRatingChange }) {
  useEffect(() => {
    if (moderator) document.title = 'Reviews · Administration · ByteTech';
  }, [moderator]);
  const [page, setPage] = useState(1);
  const [posted, setPosted] = useState(false);
  const path = product ? `/products/${product.id}/reviews` : moderator ? '/admin/reviews' : '/users/me/reviews';
  const { data, error, reload } = useApi(`${path}?page=${page}`);
  function refresh(next) {
    if (page === next) reload();
    else setPage(next);
  }
  return <section className="panel reviews">
    <div className="page-heading">
      <h2>{product ? 'Customer reviews' : moderator ? 'Reviews' : 'Your reviews'}</h2>
      {product && <Rating product={product} />}
    </div>
    {error ? <p className="error" role="alert">{error.message}</p> : !data ? <p role="status">Loading reviews…</p> : <>
      {product && (posted ? <p className="success" role="status">Thank you for your review.</p>
        : data.canReview && user ? <ReviewForm productId={product.id} userId={user.id} onSaved={() => {
          setPosted(true);
          refresh(1);
          onRatingChange();
        }} /> : <p className="small muted">Each buyer can review a product once after delivery.
          {user === null && <> <Link to="/login" state={{ from: `/products/${product.id}` }}>Log in</Link> to review your purchase.</>}
        </p>)}
      {data.reviews.length === 0 && !product && <p>No reviews yet.</p>}
      <ul className="review-list">
        {data.reviews.map(review => <Review key={review.id} review={review} moderator={moderator}
          owner={!product || review.isMine ? user : null}
          onChange={removed => {
            if (removed) setPosted(false);
            refresh(removed && data.reviews.length === 1 && page > 1 ? page - 1 : page);
            onRatingChange?.();
          }} />)}
      </ul>
      {(data.pagination.totalPages > 1 || page > 1) && <nav className="pagination" aria-label="Review pages">
        {page > 1 && <button onClick={() => setPage(page - 1)}>Previous reviews</button>}
        {page < data.pagination.totalPages && <button onClick={() => setPage(page + 1)}>Next reviews</button>}
      </nav>}
    </>}
  </section>;
}
