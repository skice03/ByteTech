import { Router } from 'express';
import { adminReviewRoutes } from '../catalog/reviews.js';
import { orderStatusRoutes } from '../orders/routes.js';
import { adminCatalogRoutes, createAdminCatalogStore } from './catalog.js';
import { adminOrderRoutes, createAdminOrderStore } from './orders.js';

export function createAdminRoutes(db, security, { uploadDir, stores = {} } = {}) {
  const router = Router();
  // Every admin route, including multipart uploads, requires an administrator; every write requires CSRF.
  router.use(security.requireLogin, security.requireAdmin, security.protectWrites);
  router.get('/session', (req, res) => res.json({ user: req.account.user }));
  router.use('/reviews', adminReviewRoutes(db, security));
  router.use(adminCatalogRoutes({ store: stores.catalog ?? createAdminCatalogStore(db, uploadDir), security }));
  router.use('/orders', adminOrderRoutes({ store: stores.orders ?? createAdminOrderStore(db) }));
  router.use('/orders', orderStatusRoutes(db, security));
  return router;
}
