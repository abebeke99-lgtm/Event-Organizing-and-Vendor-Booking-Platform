import { getRolePermissionPolicy } from '../src/lib/rbac.js';

export const ADMIN_TEST_PERMISSION_KEYS = Object.freeze(
  getRolePermissionPolicy('admin').filter((permission) => permission !== 'admin:*'),
);

export async function createAdminPermissionFixture(executor, { name, description }) {
  const role = await executor.query(
    'INSERT INTO roles (name, description, is_admin, is_active) VALUES ($1, $2, TRUE, TRUE) RETURNING id',
    [name, description],
  );
  const roleId = role.rows[0]?.id;
  if (!roleId) throw new Error('Failed to create an authorized administrator test role.');
  await executor.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT $1, p.id FROM permissions p
     WHERE p.permission_key <> 'admin:*'
     ON CONFLICT (role_id, permission_id) DO NOTHING`,
    [roleId],
  );
  return roleId;
}
