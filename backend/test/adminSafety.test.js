import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  ACTIVE_ADMINISTRATOR_ROLE_SQL,
  assertActiveAdministratorRemains,
  isAdministratorRole,
} from '../src/lib/adminSafety.js';

const adminRoutes = await readFile(new URL('../src/routes/postgresAdmin.js', import.meta.url), 'utf8');

test('administrator role identity uses active flags or normalized main_role, not display names', () => {
  assert.equal(isAdministratorRole({ main_role: ' ADMIN ' }), true);
  assert.equal(isAdministratorRole({ is_admin: true, name: 'Operators' }), true);
  assert.equal(isAdministratorRole({ name: 'Administrator' }), false);
  assert.match(ACTIVE_ADMINISTRATOR_ROLE_SQL, /LOWER\(TRIM\(r\.main_role\)\) = 'admin'/);
});

test('last-active-administrator check serializes each removal form and rejects zero remaining admins', async () => {
  const queries = [];
  const executor = {
    async query(sql, values) {
      queries.push({ sql, values });
      return { rows: [{ total: 0 }] };
    },
  };

  for (const options of [
    { excludeRoleId: 7 },
    { excludeUserId: 21 },
    { excludeAssignment: { userId: 21, roleId: 7 } },
  ]) {
    await assert.rejects(
      assertActiveAdministratorRemains(executor, options),
      { status: 409, message: 'At least one active administrator must remain.' },
    );
  }
  assert.deepEqual(queries.map(({ values }) => values), [[7], [21], [21, 7]]);
  assert.ok(queries.every(({ sql }) => (
    sql.includes("u.status = 'active'")
      && sql.includes('u.email_verified = TRUE')
      && sql.includes('r.is_active = TRUE')
      && sql.includes(ACTIVE_ADMINISTRATOR_ROLE_SQL)
  )));
});

test('administrator routes protect role removal/reassignment, account suspension, role deactivation and deletion', () => {
  assert.match(
    adminRoutes,
    /excludeAssignment:\s*\{\s*userId:\s*userId\.data,\s*roleId:\s*roleId\.data\s*\}/,
  );
  assert.match(adminRoutes, /excludeUserId:\s*userId\.data/);
  assert.match(adminRoutes, /excludeUserId:\s*id\.data/);
  assert.match(adminRoutes, /excludeRoleId:\s*roleId\.data/);
  assert.match(adminRoutes, /assertRoleCanBeDisabled\(client, role\.id, role\)/);
});
