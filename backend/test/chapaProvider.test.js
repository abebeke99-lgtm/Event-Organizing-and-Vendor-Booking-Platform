import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { createPaymentProvider } from '../src/providers/chapa.js';

const webhookSecret = 'sandbox-webhook-secret-for-tests-only';
const environment = {
  CHAPA_SECRET_KEY: 'CHASECK_TEST-not-a-real-credential',
  CHAPA_WEBHOOK_SECRET: webhookSecret,
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('Chapa checkout uses ETB and accepts only its HTTPS hosted checkout URL', async () => {
  let requestUrl;
  let requestOptions;
  const provider = await createPaymentProvider({
    environment,
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestOptions = options;
      return jsonResponse({
        status: 'success',
        data: { checkout_url: 'https://checkout.chapa.co/checkout/payment/test-session' },
      });
    },
  });

  const result = await provider.initiatePayment({
    amount: '25.50',
    currency: 'ETB',
    email: 'customer@example.test',
    firstName: 'Test',
    lastName: 'Customer',
    transactionReference: 'EH-test-reference',
    returnUrl: 'https://eventhub.example.test/customer/dashboard?view=payments',
  });

  assert.equal(requestUrl, 'https://api.chapa.co/v1/transaction/initialize');
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers.Authorization, `Bearer ${environment.CHAPA_SECRET_KEY}`);
  assert.deepEqual(JSON.parse(requestOptions.body), {
    amount: '25.50',
    currency: 'ETB',
    email: 'customer@example.test',
    first_name: 'Test',
    last_name: 'Customer',
    tx_ref: 'EH-test-reference',
    return_url: 'https://eventhub.example.test/customer/dashboard?view=payments',
    customization: {
      title: 'EventHub booking payment',
      description: 'EventHub vendor booking',
    },
  });
  assert.deepEqual(result, { checkoutUrl: 'https://checkout.chapa.co/checkout/payment/test-session' });
});

test('Chapa verification returns only provider-verified transaction details', async () => {
  const provider = await createPaymentProvider({
    environment,
    fetchImpl: async (url, options) => {
      assert.equal(url, 'https://api.chapa.co/v1/transaction/verify/EH-test-reference');
      assert.equal(options.headers.Authorization, `Bearer ${environment.CHAPA_SECRET_KEY}`);
      return jsonResponse({
        status: 'success',
        data: {
          tx_ref: 'EH-test-reference',
          reference: 'chapa-provider-reference',
          status: 'success',
          amount: '25.50',
          currency: 'ETB',
        },
      });
    },
  });

  assert.deepEqual(await provider.verifyPayment({ transactionReference: 'EH-test-reference' }), {
    eventId: 'chapa:chapa-provider-reference:success',
    type: 'payment.succeeded',
    status: 'success',
    transactionReference: 'EH-test-reference',
    providerTransactionId: 'chapa-provider-reference',
    amount: '25.50',
    currency: 'ETB',
  });
});

test('Chapa webhook requires a valid signature and re-verifies against the provider API', async () => {
  let verificationCalls = 0;
  const provider = await createPaymentProvider({
    environment,
    fetchImpl: async () => {
      verificationCalls += 1;
      return jsonResponse({
        status: 'success',
        data: {
          tx_ref: 'EH-test-reference',
          reference: 'chapa-provider-reference',
          status: 'success',
          amount: '25.50',
          currency: 'ETB',
        },
      });
    },
  });
  const webhook = {
    event: 'charge.success',
    type: 'API',
    tx_ref: 'EH-test-reference',
    amount: '0.01',
    currency: 'USD',
    status: 'success',
  };
  const rawBody = Buffer.from(JSON.stringify(webhook));
  const signature = createHmac('sha256', webhookSecret)
    .update(JSON.stringify(webhook))
    .digest('hex');

  assert.equal(await provider.verifyWebhook({
    headers: { 'x-chapa-signature': '0'.repeat(64) },
    rawBody,
  }), null);
  assert.equal(verificationCalls, 0);

  assert.deepEqual(await provider.verifyWebhook({
    headers: { 'x-chapa-signature': signature },
    rawBody,
  }), {
    eventId: 'chapa:chapa-provider-reference:success',
    type: 'payment.succeeded',
    transactionReference: 'EH-test-reference',
    providerTransactionId: 'chapa-provider-reference',
    amount: '25.50',
    currency: 'ETB',
  });
  assert.equal(verificationCalls, 1);
});

test('Chapa acknowledges signed events that are still pending without processing payment data', async () => {
  const provider = await createPaymentProvider({
    environment,
    fetchImpl: async () => jsonResponse({
      status: 'success',
      data: {
        tx_ref: 'EH-test-reference',
        status: 'pending',
        amount: '25.50',
        currency: 'ETB',
      },
    }),
  });
  const webhook = { event: 'charge.success', type: 'API', tx_ref: 'EH-test-reference' };
  const rawBody = Buffer.from(JSON.stringify(webhook));
  const signature = createHmac('sha256', webhookSecret)
    .update(JSON.stringify(webhook))
    .digest('hex');
  assert.deepEqual(await provider.verifyWebhook({
    headers: { 'x-chapa-signature': signature },
    rawBody,
  }), { ignored: true });
});

test('Chapa rejects untrusted hosted checkout URLs and mismatched verified references', async () => {
  const invalidCheckout = await createPaymentProvider({
    environment,
    fetchImpl: async () => jsonResponse({
      status: 'success',
      data: { checkout_url: 'https://attacker.example.test/checkout' },
    }),
  });
  await assert.rejects(invalidCheckout.initiatePayment({
    amount: '10.00',
    currency: 'ETB',
    email: 'customer@example.test',
    firstName: 'Test',
    lastName: 'Customer',
    transactionReference: 'EH-test-reference',
    returnUrl: 'https://eventhub.example.test/customer/dashboard',
  }), /valid hosted checkout/);

  const mismatchedVerification = await createPaymentProvider({
    environment,
    fetchImpl: async () => jsonResponse({
      status: 'success',
      data: {
        tx_ref: 'different-reference',
        status: 'success',
        amount: '10.00',
        currency: 'ETB',
      },
    }),
  });
  await assert.rejects(mismatchedVerification.verifyPayment({
    transactionReference: 'EH-test-reference',
  }), /different transaction reference/);
});

test('Chapa fails closed when credentials are absent and does not claim unsupported refunds', async () => {
  await assert.rejects(createPaymentProvider({ environment: {} }), /CHAPA_SECRET_KEY and CHAPA_WEBHOOK_SECRET/);
  const provider = await createPaymentProvider({ environment, fetchImpl: async () => jsonResponse({}) });
  await assert.rejects(provider.refundPayment(), /official merchant refund API/);
});
