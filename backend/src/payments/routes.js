import express from 'express';
import { HttpError } from '../errors.js';
import { object, pathId } from '../validation.js';
import { openSession } from './stripe.js';

function requireGateway(gateway) {
  if (!gateway) throw new HttpError(503, 'Configure Stripe sandbox keys to enable payments.');
}

export function stripeWebhook(gateway, store) {
  return [express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
    requireGateway(gateway);
    let event;
    try {
      event = gateway.verifyEvent(req.body, req.get('stripe-signature'));
    } catch {
      throw new HttpError(400, 'Invalid Stripe webhook signature.');
    }
    if (event.livemode !== false) throw new HttpError(400, 'Only sandbox events are accepted.');
    if (['checkout.session.completed', 'checkout.session.expired'].includes(event.type) &&
        event.data.object.metadata?.application === 'bytetech' && event.data.object.metadata.attempt) {
      await store.applyEvent(event);
    }
    res.json({ received: true });
  }];
}

export function paymentRoutes({ gateway, store, security, origin }) {
  const router = express.Router();
  router.get('/orders/:id/payment', security.requireLogin, async (req, res) => {
    res.json({ order: await store.readOrder(req.account.user.id, pathId(req.params.id, 'order')) });
  });
  router.post('/orders/:id/payment-session', security.requireLogin, security.protectCsrf, async (req, res) => {
    object(req.body, []);
    requireGateway(gateway);
    const attempt = await store.prepare(req.account.user.id, pathId(req.params.id, 'order'));
    const session = await openSession(gateway, attempt, origin);
    if (session.livemode !== false || !session.id?.startsWith('cs_test_')) throw new HttpError(502, 'Expected a sandbox session.');
    await store.recordSession(attempt, session);
    if (session.status === 'expired') throw new HttpError(409, 'Checkout expired. Choose Pay again to start a new session.');
    if (session.status !== 'open' || !session.url) {
      throw new HttpError(409, 'Checkout has ended. Refresh the order after Stripe delivers its webhook.');
    }
    res.json({ url: session.url });
  });
  return router;
}
