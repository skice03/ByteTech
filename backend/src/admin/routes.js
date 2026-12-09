import { Router } from 'express';
import { orderStatusRoutes } from '../orders/routes.js';

export function createAdminRoutes(db, security) {
  const router = Router();
  router.use(security.requireLogin, security.requireAdmin, security.protectWrites);
  router.get('/session', (req, res) => res.json({ user: req.account.user }));
  router.use('/orders', orderStatusRoutes(db, security));
  return router;
}
