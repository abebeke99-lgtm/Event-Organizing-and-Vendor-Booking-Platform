import assert from 'node:assert/strict';
import test from 'node:test';
import bcrypt from 'bcryptjs';
import {
  AdministratorProvisioningError,
  getAdministratorBootstrapConfig,
  provisionAdministrator,
} from '../src/lib/adminProvisioning.js';

function createDatabase({ existing = [], roles = [{ id: 7 }], duplicateInsert = false } = {}) {
  const statements = [];
  const transaction = { started: false, committed: false, rolledBack: false, released: false };
  const connection = {
    async beginTransaction() { transaction.started = true; },
    async execute(sql, values = []) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT id FROM users')) return [existing, []];
      if (sql.startsWith('SELECT id FROM roles')) return [roles, []];
      if (sql.startsWith('INSERT INTO users')) {
        if (duplicateInsert) throw Object.assign(new Error('duplicate key'), { code: 'ER_DUP_ENTRY' });
        return [{ insertId: 31 }, []];
      }
      return [{ affectedRows: 1 }, []];
    },
    async commit() { transaction.committed = true; },
    async rollback() { transaction.rolledBack = true; },
    release() { transaction.released = true; },
  };
  return {
    database: { async getConnection() { return connection; } },
    statements,
    transaction,
  };
}

function createPostgresDatabase({ existing = [], adminRoles = [{ id: 7 }], superAdminRoles = [{ id: 8 }], assignedSuperAdmins = [] } = {}) {
  const statements = [];
  const transaction = { started: false, committed: false, rolledBack: false };
  const connection = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.startsWith('SELECT id FROM users')) return { rows: existing };
      if (sql.includes('is_super_admin = TRUE')) return { rows: superAdminRoles };
      if (sql.includes('is_super_admin = FALSE')) return { rows: adminRoles };
      if (sql.startsWith('SELECT user_id FROM user_roles')) return { rows: assignedSuperAdmins };
      if (sql.startsWith('INSERT INTO users')) return { rows: [{ id: 31 }] };
      return { rows: [] };
    },
  };
  return {
    database: {
      async query() { return { rows: [] }; },
      async inTransaction(work) {
        transaction.started = true;
        try {
          const result = await work(connection);
          transaction.committed = true;
          return result;
        } catch (error) {
          transaction.rolledBack = true;
          throw error;
        }
      },
    },
    statements,
    transaction,
  };
}

const credentials = {
  email: '  ADMIN@example.test ',
  name: '  Initial Administrator ',
  password: 'abcdefghijkl',
};

test('initial admin provisioning stores only a bcrypt hash and links the active Admin role transactionally', async () => {
  const state = createDatabase();
  await provisionAdministrator(state.database, credentials);

  assert.equal(state.transaction.started, true);
  assert.equal(state.transaction.committed, true);
  assert.equal(state.transaction.rolledBack, false);
  assert.equal(state.transaction.released, true);
  const userInsert = state.statements.find(({ sql }) => sql.startsWith('INSERT INTO users'));
  assert.match(userInsert.sql, /password_hash/);
  assert.deepEqual(userInsert.values.slice(0, 2), ['Initial Administrator', 'admin@example.test']);
  assert.notEqual(userInsert.values[2], credentials.password);
  assert.equal(await bcrypt.compare(credentials.password, userInsert.values[2]), true);
  assert.doesNotMatch(JSON.stringify(state.statements), new RegExp(credentials.password));
  assert.deepEqual(
    state.statements.find(({ sql }) => sql.startsWith('INSERT INTO user_roles')).values,
    [31, 7],
  );
});

test('explicit Super Administrator bootstrap assigns only an empty protected role', async () => {
  const state = createPostgresDatabase();
  await provisionAdministrator(state.database, { ...credentials, superAdmin: true }, async () => 'synthetic-hash');

  assert.equal(state.transaction.committed, true);
  assert.ok(state.statements.some(({ sql }) => sql.includes('is_super_admin = TRUE')));
  assert.deepEqual(
    state.statements.find(({ sql }) => sql.startsWith('INSERT INTO user_roles')).values,
    [31, 8],
  );

  const alreadyAssigned = createPostgresDatabase({ assignedSuperAdmins: [{ user_id: 9 }] });
  await assert.rejects(
    provisionAdministrator(alreadyAssigned.database, { ...credentials, superAdmin: true }, async () => 'unused'),
    { name: 'AdministratorProvisioningError', message: /already has an assigned account/ },
  );
  assert.equal(alreadyAssigned.transaction.rolledBack, true);
  assert.equal(alreadyAssigned.statements.some(({ sql }) => sql.startsWith('INSERT INTO users')), false);
});

test('existing account email is refused without hashing or modifying records', async () => {
  const existingAccount = { id: 9, password_hash: 'unchanged-existing-password-hash' };
  const state = createDatabase({ existing: [existingAccount] });
  let hashCalled = false;
  await assert.rejects(
    provisionAdministrator(state.database, credentials, async () => {
      hashCalled = true;
      return 'unused';
    }),
    { name: 'AdministratorProvisioningError', message: /already exists/ },
  );
  assert.equal(hashCalled, false);
  assert.equal(state.transaction.committed, false);
  assert.equal(state.transaction.rolledBack, true);
  assert.equal(state.statements.some(({ sql }) => sql.startsWith('INSERT')), false);
  assert.equal(state.statements.some(({ sql }) => /UPDATE\s+users/i.test(sql)), false);
  assert.equal(existingAccount.password_hash, 'unchanged-existing-password-hash');
});

test('concurrent duplicate insert is rolled back and reported without changing the existing account', async () => {
  const state = createDatabase({ duplicateInsert: true });
  await assert.rejects(
    provisionAdministrator(state.database, credentials, async () => 'synthetic-hash'),
    { name: 'AdministratorProvisioningError', message: /already exists/ },
  );
  assert.equal(state.transaction.committed, false);
  assert.equal(state.transaction.rolledBack, true);
  assert.equal(state.statements.some(({ sql }) => sql.startsWith('INSERT INTO user_roles')), false);
});

test('provisioning requires an active administrator role and valid secret configuration', async () => {
  const missingRole = createDatabase({ roles: [] });
  await assert.rejects(
    provisionAdministrator(missingRole.database, credentials, async () => 'unused'),
    { name: 'AdministratorProvisioningError', message: /Active Admin role is missing/ },
  );
  assert.equal(missingRole.transaction.rolledBack, true);

  const invalidPassword = createDatabase();
  await assert.rejects(
    provisionAdministrator(invalidPassword.database, { ...credentials, password: 'short' }),
    (error) => error instanceof AdministratorProvisioningError && /between 12 and 16 characters/.test(error.message),
  );
  assert.equal(invalidPassword.transaction.started, false);
});

test('bootstrap configuration requires all variables and validates email and password length', () => {
  assert.throws(
    () => getAdministratorBootstrapConfig({}),
    (error) => error instanceof AdministratorProvisioningError
      && /ADMIN_BOOTSTRAP_EMAIL, ADMIN_BOOTSTRAP_NAME, ADMIN_BOOTSTRAP_PASSWORD/.test(error.message),
  );
  assert.throws(
    () => getAdministratorBootstrapConfig({
      ADMIN_BOOTSTRAP_EMAIL: 'not-an-email',
      ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
      ADMIN_BOOTSTRAP_PASSWORD: credentials.password,
    }),
    { name: 'AdministratorProvisioningError', message: /valid email address/ },
  );
  assert.throws(
    () => getAdministratorBootstrapConfig({
      ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
      ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
      ADMIN_BOOTSTRAP_PASSWORD: 'too-short',
    }),
    { name: 'AdministratorProvisioningError', message: /between 12 and 16 characters/ },
  );
  assert.throws(
    () => getAdministratorBootstrapConfig({
      ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
      ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
      ADMIN_BOOTSTRAP_PASSWORD: '😀'.repeat(17),
    }),
    { name: 'AdministratorProvisioningError', message: /between 12 and 16 characters/ },
  );
  assert.equal(getAdministratorBootstrapConfig({
    ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
    ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
    ADMIN_BOOTSTRAP_PASSWORD: '!@#$%^&*()_+',
  }).password, '!@#$%^&*()_+');
  assert.equal(getAdministratorBootstrapConfig({
    ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
    ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
    ADMIN_BOOTSTRAP_PASSWORD: '!@#$%^&*()_+',
    ADMIN_BOOTSTRAP_SUPER_ADMIN: 'true',
  }).superAdmin, true);
  assert.throws(
    () => getAdministratorBootstrapConfig({
      ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
      ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
      ADMIN_BOOTSTRAP_PASSWORD: '!@#$%^&*()_+',
      ADMIN_BOOTSTRAP_SUPER_ADMIN: 'yes',
    }),
    { name: 'AdministratorProvisioningError', message: /must be true or false/ },
  );
  assert.throws(
    () => getAdministratorBootstrapConfig({
      ADMIN_BOOTSTRAP_EMAIL: 'admin@example.test',
      ADMIN_BOOTSTRAP_NAME: 'Initial Administrator',
      ADMIN_BOOTSTRAP_PASSWORD: '12345678901234567',
    }),
    { name: 'AdministratorProvisioningError', message: /between 12 and 16 characters/ },
  );
});
