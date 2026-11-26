import { createHmac, timingSafeEqual } from 'node:crypto';

const API_ORIGIN = 'https://api.chapa.co';
const CHECKOUT_HOST = 'checkout.chapa.co';
const REQUEST_TIMEOUT_MS = 15_000;

function isEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(left || '') || !/^[a-f0-9]{64}$/i.test(right || '')) return false;
  const leftBuffer = Buffer.from(left, 'hex');
  const rightBuffer = Buffer.from(right, 'hex');
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function getVerifiedData(response) {
  const envelope = asRecord(response);
  const data = asRecord(envelope?.data);
  if (envelope?.status !== 'success' || !data) {
    throw new Error('Chapa did not verify the transaction.');
  }
  const status = String(data.status || '').toLowerCase();
  const transactionReference = String(data.tx_ref || '').trim();
  const amount = String(data.amount ?? '').trim();
  const currency = String(data.currency || '').trim().toUpperCase();
  if (!['success', 'failed', 'cancelled', 'pending'].includes(status)
    || !transactionReference || !/^(0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(amount)
    || !/^[A-Z]{3}$/.test(currency)) {
    throw new Error('Chapa returned incomplete transaction verification data.');
  }
  return {
    status,
    transactionReference,
    providerTransactionId: String(data.reference || '').trim() || null,
    amount,
    currency,
  };
}

export async function createPaymentProvider({
  environment = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const secretKey = String(environment.CHAPA_SECRET_KEY || '').trim();
  const webhookSecret = String(environment.CHAPA_WEBHOOK_SECRET || '').trim();
  if (!secretKey || !webhookSecret) {
    throw new Error('CHAPA_SECRET_KEY and CHAPA_WEBHOOK_SECRET are required to configure Chapa payments.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  async function request(url, options) {
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error('Chapa is temporarily unavailable.');
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('Chapa returned an invalid response.');
    }
    if (!response.ok) throw new Error('Chapa rejected the payment request.');
    return payload;
  }

  async function verifyPayment({ transactionReference }) {
    const reference = String(transactionReference || '').trim();
    if (!/^[A-Za-z0-9_-]{1,190}$/.test(reference)) {
      throw new Error('A valid Chapa transaction reference is required.');
    }
    const response = await request(
      `${API_ORIGIN}/v1/transaction/verify/${encodeURIComponent(reference)}`,
      { method: 'GET', headers: { Authorization: `Bearer ${secretKey}` } },
    );
    const verified = getVerifiedData(response);
    if (verified.transactionReference !== reference) {
      throw new Error('Chapa verified a different transaction reference.');
    }
    return {
      eventId: `chapa:${verified.providerTransactionId || reference}:${verified.status}`,
      type: verified.status === 'success' ? 'payment.succeeded'
        : verified.status === 'pending' ? null
          : `payment.${verified.status}`,
      ...verified,
    };
  }

  return {
    name: 'chapa',

    async initiatePayment({
      amount,
      currency,
      email,
      firstName,
      lastName,
      phoneNumber,
      transactionReference,
      returnUrl,
      description,
    }) {
      const reference = String(transactionReference || '').trim();
      const amountText = String(amount ?? '').trim();
      if (!/^[A-Za-z0-9_-]{1,190}$/.test(reference)
        || !/^(0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(amountText)
        || String(currency).toUpperCase() !== 'ETB'
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''))
        || !String(firstName || '').trim() || !String(lastName || '').trim()) {
        throw new Error('Valid Chapa payment details are required.');
      }

      const payload = {
        amount: amountText,
        currency: 'ETB',
        email: String(email).trim(),
        first_name: String(firstName).trim(),
        last_name: String(lastName).trim(),
        tx_ref: reference,
        return_url: returnUrl,
        customization: {
          title: 'EventHub booking payment',
          description: String(description || 'EventHub vendor booking').slice(0, 100),
        },
      };
      if (phoneNumber) payload.phone_number = String(phoneNumber);
      const response = await request(`${API_ORIGIN}/v1/transaction/initialize`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const envelope = asRecord(response);
      const checkoutUrl = String(envelope?.data?.checkout_url || '');
      let checkout;
      try {
        checkout = new URL(checkoutUrl);
      } catch {
        throw new Error('Chapa did not return a valid checkout URL.');
      }
      if (envelope?.status !== 'success' || checkout.protocol !== 'https:'
        || checkout.hostname !== CHECKOUT_HOST
        || !checkout.pathname.startsWith('/checkout/payment/')) {
        throw new Error('Chapa did not return a valid hosted checkout.');
      }
      return { checkoutUrl };
    },

    verifyPayment,

    async verifyWebhook({ headers, rawBody }) {
      if (!Buffer.isBuffer(rawBody)) return null;
      let payload;
      try {
        payload = asRecord(JSON.parse(rawBody.toString('utf8')));
      } catch {
        return null;
      }
      const requestHeaders = headers || {};
      const xSignature = String(requestHeaders['x-chapa-signature'] || '');
      const chapaSignature = String(requestHeaders['chapa-signature'] || '');
      const payloadSignature = createHmac('sha256', webhookSecret)
        .update(JSON.stringify(payload))
        .digest('hex');
      const secretSignature = createHmac('sha256', webhookSecret).update(webhookSecret).digest('hex');
      if (!isEqualHex(xSignature, payloadSignature)
        && !isEqualHex(chapaSignature, secretSignature)) return null;

      if (String(payload?.type || '').toLowerCase() === 'payout') return { ignored: true };
      const reference = String(payload?.tx_ref || '').trim();
      if (!reference) return { ignored: true };
      const verified = await verifyPayment({ transactionReference: reference });
      if (verified.status === 'pending' || !verified.type) return { ignored: true };
      return {
        eventId: verified.eventId,
        type: verified.type,
        transactionReference: verified.transactionReference,
        providerTransactionId: verified.providerTransactionId,
        amount: verified.amount,
        currency: verified.currency,
      };
    },

    async refundPayment() {
      throw new Error('Chapa refund processing is unavailable until its official merchant refund API is configured.');
    },
  };
}
