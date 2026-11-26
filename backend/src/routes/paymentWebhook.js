import { Router } from 'express';
import express from 'express';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { pool } from '../db.js';
import { processVerifiedProviderEvent } from '../lib/paymentManagement.js';
import { processVerifiedPostgresProviderEvent } from '../lib/postgresPaymentManagement.js';

const router = Router();
const databaseFor = (req) => req.app?.locals?.database || pool;

async function handleWebhook(req, res) {
  const providerName = String(req.params.provider || '').toLowerCase();
  const provider = providerName
    ? req.app.locals.paymentProviders?.[providerName]
    : req.app.locals.paymentProvider;
  if (!provider || typeof provider.verifyWebhook !== 'function') {
    return res.status(503).json({ error: 'Payment provider integration is not configured.' });
  }
  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'A provider-signed JSON webhook body is required.' });
  }

  let verifiedEvent;
  try {
    verifiedEvent = await provider.verifyWebhook({
      headers: req.headers,
      rawBody: req.body,
    });
  } catch {
    console.error('Payment provider webhook verification failed due to an adapter error.');
    return res.status(503).json({ error: 'Provider webhook verification is temporarily unavailable.' });
  }
  if (!verifiedEvent) return res.status(401).json({ error: 'Provider webhook verification failed.' });
  if (verifiedEvent.ignored === true) return res.status(200).json({ data: { ignored: true } });

  const processEvent = req.app.locals.databaseDialect === 'postgres'
    ? processVerifiedPostgresProviderEvent
    : processVerifiedProviderEvent;
  const result = await processEvent(databaseFor(req), provider, verifiedEvent);
  return res.json({ data: result });
}

router.post('/', express.raw({ type: 'application/json', limit: '1mb' }), asyncHandler(handleWebhook));
router.post('/:provider', express.raw({ type: 'application/json', limit: '1mb' }), asyncHandler(handleWebhook));

export default router;
