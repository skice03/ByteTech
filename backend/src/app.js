import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { createAccountStore } from './accounts/store.js';
import { createAccountRoutes } from './accounts/routes.js';
import { createSessionSecurity } from './accounts/security.js';
import { createCartStore } from './cart/store.js';
import { createCartRoutes } from './cart/routes.js';
import { reviewRoutes } from './catalog/reviews.js';
import { createCatalogStore } from './catalog/store.js';
import { createCatalogRoutes } from './catalog/routes.js';
import { HttpError } from './errors.js';
import { paymentStore } from './payments/store.js';
import { paymentRoutes, stripeWebhook } from './payments/routes.js';
import { createAdminRoutes } from './admin/routes.js';
import { createCheckoutStore } from './checkout/store.js';
import { createCheckoutRoutes } from './checkout/routes.js';
import { createOrderHistoryRoutes, createOrderHistoryStore } from './orders/history.js';
import { defaultUploadDir, serveUploads } from './uploads.js';

export function createApp({ db, corsOrigin = 'http://localhost:5173', sessionOptions = {}, stores = {}, gateway = null, attemptLimit = 20, logger = console,
  uploadDir = defaultUploadDir }) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });
  app.use(cors({ origin: corsOrigin, credentials: true }));
  const payments = stores.payments ?? paymentStore(db);
  // Stripe signs the original bytes. Mount this single callback before browser middleware.
  app.post('/api/v1/webhooks/stripe', ...stripeWebhook(gateway, payments));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.use('/uploads', serveUploads(uploadDir));

  app.get('/api/v1', (req, res) => {
    res.json({ name: 'ByteTech API', version: 'v1' });
  });
  app.get('/api/v1/health', (req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/api/v1/ready', async (req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ready', database: 'connected' });
    } catch {
      res.status(503).json({ error: 'Database unavailable.' });
    }
  });

  const accounts = stores.accounts ?? createAccountStore(db);
  const security = createSessionSecurity({ store: accounts, origin: corsOrigin, ...sessionOptions });
  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, security.trustedOrigin, security.attachSession);
  api.use('/admin', createAdminRoutes(db, security, { uploadDir, stores: stores.admin }));
  api.use(security.requireJsonWrite);
  api.use(createAccountRoutes({ store: accounts, security, attemptLimit }));
  api.use(createCatalogRoutes({ store: stores.catalog ?? createCatalogStore(db) }));
  api.use(reviewRoutes(db, security));
  api.use(paymentRoutes({ gateway, store: payments, security, origin: corsOrigin }));
  api.use('/cart', createCartRoutes({ store: stores.cart ?? createCartStore(db), security }));
  api.use(createCheckoutRoutes({ store: stores.checkout ?? createCheckoutStore(db), security }));
  api.use(createOrderHistoryRoutes({ store: stores.orders ?? createOrderHistoryStore(db), security }));
  app.use('/api/v1', api);
  app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof URIError && error.status === 400) {
      return res.status(400).json({ error: 'Invalid URL encoding.' });
    }
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON.' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body exceeds 100 KB.' });
    }
    if (error.type === 'charset.unsupported' || error.type === 'encoding.unsupported') {
      return res.status(415).json({ error: 'Unsupported request body encoding.' });
    }
    if (error instanceof HttpError) {
      return res.status(error.status).json({ error: error.message, ...(error.fields ? { fields: error.fields } : {}) });
    }
    if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ER_ACCESS_DENIED_ERROR',
      'ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE', 'PROTOCOL_CONNECTION_LOST'].includes(error.code)) {
      return res.status(503).json({ error: 'Database unavailable. Check MySQL and apply the database migration.' });
    }
    logger.error({ code: error.code ?? 'UNEXPECTED_ERROR' });
    res.status(500).json({ error: 'Internal server error.' });
  });
  return app;
}
