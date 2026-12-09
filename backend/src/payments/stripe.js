import Stripe from 'stripe';
import { HttpError } from '../errors.js';

export function sandboxStripe(secretKey, webhookSecret) {
  if (secretKey && !secretKey.startsWith('sk_test_')) throw new Error('Stripe requires a sandbox sk_test_ secret key.');
  if (webhookSecret && !webhookSecret.startsWith('whsec_')) throw new Error('Invalid Stripe webhook signing secret.');
  if (!secretKey || !webhookSecret) return null;
  const stripe = new Stripe(secretKey, { timeout: 10000, maxNetworkRetries: 1 });
  return {
    createSession: (params, key) => stripe.checkout.sessions.create(params, { idempotencyKey: key }),
    retrieveSession: id => stripe.checkout.sessions.retrieve(id),
    verifyEvent: (body, signature) => stripe.webhooks.constructEvent(body, signature, webhookSecret)
  };
}

export function minorUnits(amount) {
  // MySQL supplies an exact two-decimal RON string. Stripe expects integer bani.
  return Number(amount.replace('.', ''));
}

export async function openSession(gateway, attempt, origin) {
  const returnPage = origin + '/orders/' + attempt.orderId + '/payment';
  const params = {
    mode: 'payment', allowed_payment_method_types: ['card'], adaptive_pricing: { enabled: false },
    client_reference_id: String(attempt.orderId),
    metadata: { application: 'bytetech', attempt: attempt.idempotencyKey },
    line_items: [{ quantity: 1, price_data: {
      currency: 'ron', unit_amount: minorUnits(attempt.amount),
      product_data: { name: 'ByteTech order ' + attempt.orderNumber }
    } }],
    success_url: returnPage + '?return=success', cancel_url: returnPage
  };
  if (!attempt.sessionId && Date.now() - attempt.createdAt.getTime() >= 23 * 3600000) {
    throw new HttpError(409, 'Payment attempt requires reconciliation before retrying.');
  }
  try {
    return attempt.sessionId ? await gateway.retrieveSession(attempt.sessionId)
      : await gateway.createSession(params, attempt.idempotencyKey);
  } catch {
    throw new HttpError(502, 'Stripe could not open this payment. Try again.');
  }
}
