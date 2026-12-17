import { Router } from 'express';
import { HttpError } from '../errors.js';
import { object, pathId } from '../validation.js';

// Eligibility, public reviews and rating averages all require delivery to the author.
const purchased = (user, product) => `EXISTS (
  SELECT 1 FROM orders o JOIN order_items i ON i.order_id = o.id
  JOIN order_item_products line ON line.order_item_id = i.order_item_id
  WHERE o.user_id = ${user} AND line.product_id = ${product}
    AND o.status = 'delivered'
)`;
export const visibleReview = `r.is_hidden = FALSE AND ${purchased('r.user_id', 'r.product_id')}`;
const activeProduct = 'FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ? AND p.is_active AND c.is_active';
const columns = `r.id, r.rating, r.comment, r.created_at AS createdAt,
  CONCAT(u.first_name, ' ', LEFT(u.last_name, 1), '.') AS author`;

async function listReviews(db, query, { productId, userId, moderation = false }) {
  const { page = '1' } = query;
  if (Object.keys(query).some(key => key !== 'page') || typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page)) {
    throw new HttpError(400, 'Invalid review page.');
  }
  const pageSize = 10;
  const extra = productId ? ', r.user_id = ? AS isMine' : ', p.name AS productName, r.product_id AS productId, r.is_hidden AS isHidden';
  let from = 'FROM reviews r JOIN users u ON u.id = r.user_id JOIN products p ON p.id = r.product_id';
  const params = [];
  if (productId) {
    from += ` WHERE r.product_id = ? AND ${visibleReview}`;
    params.push(productId);
  } else if (!moderation) {
    from += ' WHERE r.user_id = ?';
    params.push(userId);
  }
  const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
  const [rows] = await db.execute(`SELECT ${columns}${extra} ${from} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    [...(productId ? [userId] : []), ...params, String(pageSize), String((Number(page) - 1) * pageSize)]);
  return {
    reviews: rows.map(row => productId ? { ...row, isMine: Boolean(row.isMine) } : { ...row, isHidden: Boolean(row.isHidden) }),
    pagination: { page: Number(page), pageSize, totalItems: Number(total), totalPages: Math.ceil(total / pageSize) }
  };
}

export function reviewRoutes(db, security) {
  const router = Router();
  router.get('/users/me/reviews', security.requireLogin, async (req, res) => {
    res.json(await listReviews(db, req.query, { userId: req.account.user.id }));
  });
  router.delete('/users/me/reviews/:reviewId', security.requireLogin, security.protectCsrf, async (req, res) => {
    const id = pathId(req.params.reviewId, 'review');
    const [result] = await db.execute('DELETE FROM reviews WHERE id = ? AND user_id = ?', [id, req.account.user.id]);
    if (!result.affectedRows) throw new HttpError(404, 'Review not found.');
    res.sendStatus(204);
  });
  router.get('/products/:productId/reviews', async (req, res) => {
    const id = pathId(req.params.productId);
    const userId = req.account?.user.id ?? null;
    const [[product]] = await db.execute(`SELECT ${purchased('?', 'p.id')} AND NOT EXISTS (
      SELECT 1 FROM reviews WHERE product_id = p.id AND user_id = ?
    ) AS canReview ${activeProduct}`, [userId, userId, id]);
    if (!product) throw new HttpError(404, 'Product not found.');
    res.json({ ...await listReviews(db, req.query, { productId: id, userId }), canReview: Boolean(product.canReview) });
  });

  router.post('/products/:productId/reviews', security.requireLogin, security.protectCsrf, async (req, res) => {
    const id = pathId(req.params.productId);
    const user = req.account.user;
    object(req.body, ['rating', 'comment']);
    const { rating, comment = '' } = req.body;
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Choose a rating from 1 to 5 stars.');
    if (typeof comment !== 'string' || [...comment].length > 1000) throw new HttpError(400, 'Use up to 1000 characters for your review.');
    try {
      // Check the purchase in the write itself. The unique key also handles simultaneous submissions.
      const [result] = await db.execute(`INSERT INTO reviews (product_id, user_id, rating, comment)
        SELECT p.id, ?, ?, ? ${activeProduct} AND ${purchased('?', 'p.id')}`, [user.id, rating, comment.trim(), id, user.id]);
      if (!result.affectedRows) throw new HttpError(403, 'You can review an available product only after your order is delivered.');
      res.status(201).json({ id: result.insertId });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'You have already reviewed this product.');
      throw error;
    }
  });
  return router;
}

export function adminReviewRoutes(db, security) {
  const router = Router();
  router.get('/', async (req, res) => res.json(await listReviews(db, req.query, { moderation: true })));
  router.patch('/:reviewId', security.requireJsonWrite, async (req, res) => {
    const id = pathId(req.params.reviewId, 'review');
    object(req.body, ['isHidden']);
    if (typeof req.body.isHidden !== 'boolean') throw new HttpError(400, 'isHidden must be a boolean.');
    const [result] = await db.execute('UPDATE reviews SET is_hidden = ? WHERE id = ?', [req.body.isHidden, id]);
    if (!result.affectedRows) throw new HttpError(404, 'Review not found.');
    res.sendStatus(204);
  });
  router.delete('/:reviewId', async (req, res) => {
    const [result] = await db.execute('DELETE FROM reviews WHERE id = ?', [pathId(req.params.reviewId, 'review')]);
    if (!result.affectedRows) throw new HttpError(404, 'Review not found.');
    res.sendStatus(204);
  });
  return router;
}
