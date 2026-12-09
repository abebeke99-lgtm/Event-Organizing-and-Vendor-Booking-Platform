import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  signOAuthRegistrationToken,
  verifyOAuthRegistrationToken,
} from '../src/lib/jwt.js';

const environment = { JWT_SECRET: 'oauth-registration-test-secret-with-32-chars' };

const identity = {
  provider: 'google',
  subject: 'verified-provider-subject',
  email: 'Planner@Example.test',
  emailVerified: true,
  name: 'Event Planner',
};

test('OAuth registration tickets preserve only the verified provider identity', async () => {
  const token = await signOAuthRegistrationToken(identity, { environment });
  const verified = await verifyOAuthRegistrationToken(token, { environment });

  assert.deepEqual(verified, {
    provider: 'google',
    subject: 'verified-provider-subject',
    email: 'planner@example.test',
    emailVerified: true,
    name: 'Event Planner',
    avatarUrl: null,
  });
  assert.equal(token.includes(identity.email), false);
});

test('OAuth registration tickets reject unverified email claims and expire', async () => {
  await assert.rejects(
    signOAuthRegistrationToken({ ...identity, emailVerified: false }, { environment }),
    /verified OAuth identity is required/i,
  );
  const expired = await signOAuthRegistrationToken(identity, {
    environment,
    expiresIn: '-1s',
  });
  await assert.rejects(
    verifyOAuthRegistrationToken(expired, { environment }),
    /exp/i,
  );
});
