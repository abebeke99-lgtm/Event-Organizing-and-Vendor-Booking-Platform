import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDemoSession,
  DEMO_ACCOUNT_STORAGE_KEY,
  DEMO_PROFILE_STORAGE_KEY,
  DEMO_SESSION_STORAGE_KEY,
  isValidDemoPassword,
  readDemoSession,
  readDemoProfile,
  saveDemoProfile,
  saveDemoAccount,
  saveDemoSession,
} from '../src/utils/demoAuth.js';

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

test('demo registration password validation matches the public password policy', () => {
  assert.equal(isValidDemoPassword('Password8'), true);
  assert.equal(isValidDemoPassword('StrongPass12'), true);
  assert.equal(isValidDemoPassword('StrongPassword12'), true);
  assert.equal(isValidDemoPassword('1234567'), false);
  assert.equal(isValidDemoPassword(`a${'é'.repeat(36)}`), false);
  assert.equal(isValidDemoPassword(null), false);
});

test('demo storage persists only non-sensitive account and session profile fields', () => {
  const storage = createStorage();
  const profile = {
    name: ' Demo User ',
    email: 'DEMO@example.com',
    role: 'customer',
    password: 'NeverStoreThis12',
    token: 'never-store-this-token',
  };

  saveDemoAccount(profile, storage);
  saveDemoSession(profile, storage);

  const storedAccountData = storage.getItem(DEMO_ACCOUNT_STORAGE_KEY);
  const storedSessionData = storage.getItem(DEMO_SESSION_STORAGE_KEY);
  assert.deepEqual(JSON.parse(storedAccountData), [{ name: 'Demo User', email: 'demo@example.com', role: 'customer' }]);
  assert.deepEqual(readDemoSession(storage), { name: 'Demo User', email: 'demo@example.com', role: 'customer' });
  assert.doesNotMatch(`${storedAccountData}${storedSessionData}`, /password|token/i);
  assert.throws(() => saveDemoAccount(profile, storage), /already exists/);
  clearDemoSession(storage);
  assert.equal(readDemoSession(storage), null);
});

test('demo profile changes persist by account without altering account role or credentials', () => {
  const storage = createStorage();
  const profile = { name: 'Demo Administrator', email: 'admin@demo.eventhub', role: 'admin' };
  saveDemoSession(profile, storage);

  assert.deepEqual(saveDemoProfile(profile.email, { full_name: 'Ada Admin', phone: '+251900000000' }, storage), {
    name: 'Ada Admin',
    phone: '+251900000000',
  });
  assert.deepEqual(readDemoProfile('ADMIN@DEMO.EVENTHUB', storage), {
    name: 'Ada Admin',
    phone: '+251900000000',
  });
  assert.deepEqual(readDemoSession(storage), profile);
  assert.deepEqual(Object.keys(JSON.parse(storage.getItem(DEMO_PROFILE_STORAGE_KEY))), ['admin@demo.eventhub']);
  assert.throws(() => saveDemoProfile(profile.email, { full_name: '', phone: '' }, storage), /valid name/);
});
