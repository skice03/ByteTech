import { Router } from 'express';
import { HttpError } from '../errors.js';
import { object, pathId } from '../validation.js';
import { cancelOrder } from './store.js';

export function orderStatusRoutes(db, security) {
  const router = Router();
  router.patch('/admin/orders/:id/status', security.requireLogin, security.protectCsrf, async (req, res) => {
    if (req.account.user.role !== 'admin') throw new HttpError(403, 'Administrator access required.');
    object(req.body, ['status']);
    if (req.body.status !== 'cancelled') throw new HttpError(400, 'Status must be cancelled.');
    const order = await cancelOrder(db, pathId(req.params.id, 'order'));
    res.json({ order });
  });
  return router;
}
