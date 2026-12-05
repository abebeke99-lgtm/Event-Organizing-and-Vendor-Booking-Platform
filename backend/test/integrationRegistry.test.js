import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  getIntegrationStatuses,
  summarizeIntegrationStatuses,
} from '../src/lib/integrationRegistry.js';

const secrets = {
  smtp: 'smtp-password-that-must-not-leak',
  google: 'google-client-secret-that-must-not-leak',
  microsoft: 'microsoft-client-secret-that-must-not-leak',
  chapa: 'chapa-secret-that-must-not-leak',
  webhook: 'chapa-webhook-secret-that-must-not-leak',
  r2: 'r2-secret-that-must-not-leak',
};

function configuredEnvironment() {
  return {
    NODE_ENV: 'test',
    FRONTEND_URL: 'https://events.example.test',
    SMTP_HOST: 'smtp.example.test',
    SMTP_PORT: '587',
    SMTP_USER: 'eventhub',
    SMTP_PASSWORD: secrets.smtp,
    SMTP_FROM: 'EventHub <mail@example.test>',
    SMTP_SECURE: 'false',
    OTP_EMAIL_SECRET: randomBytes(48).toString('base64'),
    OTP_EXPIRY_MINUTES: '15',
    GOOGLE_CLIENT_ID: '123456789012-example.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: secrets.google,
    GOOGLE_CALLBACK_URL: 'https://api.example.test/api/auth/google/callback',
    GOOGLE_PLATFORM_CALLBACK_URL: 'https://api.example.test/api/platform/oauth/google/callback',
    MICROSOFT_CLIENT_ID: '123e4567-e89b-42d3-a456-426614174000',
    MICROSOFT_CLIENT_SECRET: secrets.microsoft,
    MICROSOFT_TENANT_ID: '123e4567-e89b-42d3-a456-426614174000',
    MICROSOFT_CALLBACK_URL: 'https://api.example.test/api/auth/microsoft/callback',
    MICROSOFT_PLATFORM_CALLBACK_URL: 'https://api.example.test/api/platform/oauth/microsoft/callback',
    PAYMENT_PROVIDER_ADAPTER: 'chapa',
    CHAPA_SECRET_KEY: secrets.chapa,
    CHAPA_WEBHOOK_SECRET: secrets.webhook,
    R2_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
    R2_ACCESS_KEY_ID: 'r2-access-key-id',
    R2_SECRET_ACCESS_KEY: secrets.r2,
    R2_BUCKET_NAME: 'eventhub-test',
    R2_PUBLIC_BASE_URL: 'https://cdn.example.test',
  };
}

test('integration status exposes only safe public configuration and secret presence', () => {
  const statuses = getIntegrationStatuses({
    environment: configuredEnvironment(),
    runtime: {
      paymentProvider: { name: 'chapa' },
      storage: {},
    },
  });

  assert.deepEqual(statuses.map(({ id, configured }) => [id, configured]), [
    ['email', true],
    ['google', true],
    ['microsoft', true],
    ['payment', true],
    ['r2', true],
  ]);
  const serialized = JSON.stringify(statuses);
  for (const secret of Object.values(secrets)) assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes('R2_PUBLIC_BASE_URL'), false);
  assert.equal(statuses.find(({ id }) => id === 'r2').publicValues.bucketName, 'eventhub-test');
  assert.equal(statuses.find(({ id }) => id === 'google').publicValues.redirectUri,
    'https://api.example.test/api/platform/oauth/google/callback');
  assert.equal(statuses.find(({ id }) => id === 'google').publicValues.authRedirectUri,
    'https://api.example.test/api/auth/google/callback');
  assert.equal(statuses.find(({ id }) => id === 'email').variables
    .find(({ name }) => name === 'SMTP_PASSWORD').present, true);
});

test('missing R2 variables are reported by their actual names', () => {
  const r2 = getIntegrationStatuses({ environment: {}, runtime: {} })
    .find(({ id }) => id === 'r2');

  assert.equal(r2.status, 'not_configured');
  assert.deepEqual(r2.missingVariables, [
    'R2_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
  ]);
  assert.equal(r2.variables.some(({ name }) => name === 'R2_PUBLIC_BASE_URL'), false);
});

test('invalid R2 account and bucket values are identified without exposing credentials', () => {
  const environment = configuredEnvironment();
  environment.R2_ACCOUNT_ID = 'not-an-account-id';
  environment.R2_BUCKET_NAME = 'Invalid Bucket';
  const r2 = getIntegrationStatuses({
    environment,
    runtime: { storage: {} },
  }).find(({ id }) => id === 'r2');

  assert.equal(r2.configured, false);
  assert.deepEqual(r2.invalidVariables, ['R2_ACCOUNT_ID', 'R2_BUCKET_NAME']);
  assert.equal(JSON.stringify(r2).includes(secrets.r2), false);
});

test('OAuth setup reports the platform callback when only the auth callback is configured', () => {
  const environment = configuredEnvironment();
  delete environment.GOOGLE_PLATFORM_CALLBACK_URL;
  const google = getIntegrationStatuses({
    environment,
  }).find(({ id }) => id === 'google');

  assert.equal(google.configured, false);
  assert.deepEqual(google.missingVariables, ['GOOGLE_PLATFORM_CALLBACK_URL']);
  assert.deepEqual(google.invalidVariables, []);
  assert.ok(google.requiredVariables.includes('GOOGLE_PLATFORM_CALLBACK_URL'));
  assert.equal(google.variables.find(({ name }) => name === 'GOOGLE_PLATFORM_CALLBACK_URL').optional, false);
});

test('OAuth setup reports the auth callback when only the platform callback is configured', () => {
  const environment = configuredEnvironment();
  environment.GOOGLE_CALLBACK_URL = 'https://api.example.test/api/platform/oauth/google/callback';
  delete environment.GOOGLE_PLATFORM_CALLBACK_URL;
  const google = getIntegrationStatuses({
    environment,
  }).find(({ id }) => id === 'google');

  assert.equal(google.configured, false);
  assert.deepEqual(google.missingVariables, ['GOOGLE_AUTH_CALLBACK_URL']);
  assert.ok(google.requiredVariables.includes('GOOGLE_AUTH_CALLBACK_URL'));
  assert.equal(google.publicValues.redirectUri,
    'https://api.example.test/api/platform/oauth/google/callback');
});

test('OAuth setup reports the frontend URL required by the sign-in flow', () => {
  const environment = configuredEnvironment();
  delete environment.FRONTEND_URL;
  const google = getIntegrationStatuses({
    environment,
  }).find(({ id }) => id === 'google');

  assert.equal(google.configured, false);
  assert.ok(google.missingVariables.includes('FRONTEND_URL'));
  assert.ok(google.requiredVariables.includes('FRONTEND_URL'));
  assert.equal(google.variables.find(({ name }) => name === 'FRONTEND_URL').optional, false);
});

test('OAuth providers with malformed client IDs are not marked configured', () => {
  const environment = configuredEnvironment();
  environment.GOOGLE_CLIENT_ID = 'not-a-google-client-id';
  const google = getIntegrationStatuses({
    environment,
  }).find(({ id }) => id === 'google');

  assert.equal(google.configured, false);
  assert.deepEqual(google.invalidVariables, ['GOOGLE_CLIENT_ID']);
});

test('recent failed tests need attention while tests older than a day return to configured', () => {
  const environment = configuredEnvironment();
  const runtime = { paymentProvider: { name: 'chapa' }, storage: {} };
  const recentFailure = getIntegrationStatuses({
    environment,
    runtime,
    now: Date.now(),
    testResults: [{
      integration_key: 'r2',
      status: 'failed',
      tested_at: new Date(Date.now() - 60_000),
      duration_ms: 100,
      safe_message: 'The service could not be reached.',
      tested_by: 7,
    }],
  });
  const staleFailure = getIntegrationStatuses({
    environment,
    runtime,
    now: Date.now(),
    testResults: [{
      integration_key: 'r2',
      status: 'failed',
      tested_at: new Date(Date.now() - 25 * 60 * 60 * 1000),
      duration_ms: 100,
      safe_message: 'The service could not be reached.',
      tested_by: 7,
    }],
  });

  assert.equal(recentFailure.find(({ id }) => id === 'r2').status, 'failed');
  assert.equal(staleFailure.find(({ id }) => id === 'r2').status, 'configured');
  const summary = summarizeIntegrationStatuses(recentFailure);
  assert.equal(summary.activeIntegrations, summary.configured);
  assert.equal(summary.needsAttention, 1);
});
