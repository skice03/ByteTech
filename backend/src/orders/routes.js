import { Router } from 'express';
import { HttpError } from '../errors.js';
import { object, pathId } from '../validation.js';
import { advanceOrder, cancelOrder } from './store.js';

export function orderStatusRoutes(db, security) {
  const router = Router();
  router.patch('/:id/status', security.requireJsonWrite, async (req, res) => {
    object(req.body, ['status']);
    const orderId = pathId(req.params.id, 'order');
    const { status } = req.body;
    if (status === 'paid') throw new HttpError(400, 'Only a verified Stripe payment can mark an order paid.');
    if (!['shipped', 'delivered', 'cancelled'].includes(status)) {
      throw new HttpError(400, 'Status must be shipped, delivered or cancelled.');
    }
    const order = status === 'cancelled' ? await cancelOrder(db, orderId) : await advanceOrder(db, orderId, status);
    res.json({ order });
  });
  return router;
}
