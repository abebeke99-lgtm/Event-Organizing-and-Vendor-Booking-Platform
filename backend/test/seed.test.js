import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import test from 'node:test';
import {
  ensureSeedUser,
  hashSeedPasswords,
  readSeedConfiguration,
  SeedConfigurationError,
  SeedDataError,
} from '../../scripts/database/seed.js';

const adminTestPassword = ['A', 'a', '1', 'x'.repeat(11)].join('');
const sampleTestPassword = ['A', 'a', '1', 'x'.repeat(21)].join('');

function seedEnvironment(overrides = {}) {
  return {
    ADMIN_EMAIL: 'admin@example.test',
    SEED_ADMIN_PASSWORD: adminTestPassword,
    SEED_CUSTOMER_PASSWORD: sampleTestPassword,
    SEED_VENDOR_PASSWORD: sampleTestPassword,
    ...overrides,
  };
}

test('seed configuration reports all missing required variables without exposing values', () => {
  assert.throws(
    () => readSeedConfiguration({}),
    (error) => {
      assert.ok(error instanceof SeedConfigurationError);
      for (const name of [
        'ADMIN_EMAIL',
        'SEED_ADMIN_PASSWORD',
        'SEED_CUSTOMER_PASSWORD',
        'SEED_VENDOR_PASSWORD',
      ]) {
        assert.match(error.message, new RegExp(name));
      }
      assert.doesNotMatch(error.message, new RegExp(sampleTestPassword));
      return true;
    },
  );
});

test('seed configuration maps all three environment passwords to canonical roles', () => {
  const environment = seedEnvironment({
    SEED_ADMIN_PASSWORD: adminTestPassword,
    SEED_CUSTOMER_PASSWORD: `${sampleTestPassword}c`,
    SEED_VENDOR_PASSWORD: `${sampleTestPassword}p`,
  });
  const accounts = readSeedConfiguration(environment);

  assert.deepEqual(accounts.map(({ role }) => role), ['admin', 'customer', 'provider']);
  assert.deepEqual(accounts.map(({ password }) => password), [
    environment.SEED_ADMIN_PASSWORD,
    environment.SEED_CUSTOMER_PASSWORD,
    environment.SEED_VENDOR_PASSWORD,
  ]);
  assert.equal(accounts[2].email, 'provider@example.com');
});

test('seed configuration rejects an admin email that collides with a sample account', () => {
  assert.throws(
    () => readSeedConfiguration(seedEnvironment({ ADMIN_EMAIL: 'PROVIDER@example.com' })),
    /ADMIN_EMAIL must be different from the sample customer and provider addresses/,
  );
});

test('seed configuration enforces password policy and the bcrypt byte limit', () => {
  assert.throws(
    () => readSeedConfiguration(seedEnvironment({ SEED_CUSTOMER_PASSWORD: 'short' })),
    (error) => {
      assert.ok(error instanceof SeedConfigurationError);
      assert.match(error.message, /SEED_CUSTOMER_PASSWORD/);
      return true;
    },
  );
  assert.throws(
    () => readSeedConfiguration(seedEnvironment({ SEED_VENDOR_PASSWORD: `${sampleTestPassword}é`.repeat(4) })),
    (error) => {
      assert.ok(error instanceof SeedConfigurationError);
      assert.match(error.message, /SEED_VENDOR_PASSWORD/);
      return true;
    },
  );
});

test('seed password hashes verify against their configured values', async () => {
  const accounts = readSeedConfiguration(seedEnvironment());
  const passwordHashes = await hashSeedPasswords(accounts);

  assert.equal(passwordHashes.length, accounts.length);
  for (const [index, account] of accounts.entries()) {
    assert.notEqual(passwordHashes[index], account.password);
    assert.equal(await bcrypt.compare(account.password, passwordHashes[index]), true);
  }
});

test('new seed users receive only the requested canonical role assignment', async () => {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith('INSERT INTO users')) return { rows: [{ id: 42 }] };
      if (sql.startsWith('INSERT INTO user_roles')) return { rows: [] };
      throw new Error('Unexpected seed query.');
    },
  };
  const account = readSeedConfiguration(seedEnvironment())[2];

  const userId = await ensureSeedUser(client, account, 'bcrypt-hash', 17);

  assert.equal(userId, 42);
  assert.equal(statements.length, 2);
  assert.match(statements[0].sql, /ON CONFLICT \(LOWER\(email\)\) DO NOTHING/);
  assert.doesNotMatch(statements[0].sql, /DO UPDATE|SET full_name|SET password_hash/);
  assert.deepEqual(statements[0].values, [account.name, account.email, 'bcrypt-hash']);
  assert.match(statements[1].sql, /ON CONFLICT \(user_id, role_id\) DO NOTHING/);
  assert.deepEqual(statements[1].values, [42, 17]);
});

test('existing seed users are reused without password changes or duplicate role assignments', async () => {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith('INSERT INTO users')) return { rows: [] };
      if (sql.startsWith('SELECT id FROM users')) return { rows: [{ id: 42 }] };
      if (sql.startsWith('SELECT 1 FROM user_roles')) return { rows: [{ '?column?': 1 }] };
      throw new Error('Unexpected seed query.');
    },
  };
  const account = readSeedConfiguration(seedEnvironment())[1];

  const firstUserId = await ensureSeedUser(client, account, 'new-hash', 11);
  const secondUserId = await ensureSeedUser(client, account, 'another-new-hash', 11);

  assert.equal(firstUserId, 42);
  assert.equal(secondUserId, 42);
  assert.equal(statements.filter(({ sql }) => sql.startsWith('INSERT INTO users')).length, 2);
  assert.equal(statements.filter(({ sql }) => sql.startsWith('SELECT id FROM users')).length, 2);
  assert.equal(statements.filter(({ sql }) => sql.startsWith('SELECT 1 FROM user_roles')).length, 2);
  assert.equal(statements.some(({ sql }) => sql.startsWith('INSERT INTO user_roles')), false);
});

test('seed refuses to assign a role to an existing account with a different role', async () => {
  const statements = [];
  const client = {
    async query(sql, values) {
      statements.push({ sql, values });
      if (sql.startsWith('INSERT INTO users')) return { rows: [] };
      if (sql.startsWith('SELECT id FROM users')) return { rows: [{ id: 42 }] };
      if (sql.startsWith('SELECT 1 FROM user_roles')) return { rows: [] };
      throw new Error('Unexpected seed query.');
    },
  };
  const account = readSeedConfiguration(seedEnvironment())[0];

  await assert.rejects(
    ensureSeedUser(client, account, 'new-hash', 1),
    (error) => {
      assert.ok(error instanceof SeedDataError);
      assert.match(error.message, /refusing to change that account/);
      return true;
    },
  );
  assert.equal(statements.some(({ sql }) => sql.startsWith('INSERT INTO user_roles')), false);
});
