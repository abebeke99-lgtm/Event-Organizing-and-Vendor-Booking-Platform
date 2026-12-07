import { getMainRoleName } from './rbac.js';

export const ACTIVE_ADMINISTRATOR_ROLE_SQL = `(
  r.is_admin = TRUE
  OR r.is_super_admin = TRUE
  OR LOWER(TRIM(r.main_role)) = 'admin'
)`;

export function isAdministratorRole(role) {
  return Boolean(role?.is_admin === true
    || role?.is_super_admin === true
    || getMainRoleName(role?.main_role) === 'admin');
}

export async function assertActiveAdministratorRemains(executor, {
  excludeRoleId,
  excludeUserId,
  excludeAssignment,
} = {}) {
  const values = [];
  const conditions = [
    "u.status = 'active'",
    'u.email_verified = TRUE',
    "(u.registration_review_status IS NULL OR u.registration_review_status = 'approved')",
    'u.deleted_at IS NULL',
    'r.is_active = TRUE',
    ACTIVE_ADMINISTRATOR_ROLE_SQL,
  ];

  if (excludeRoleId !== undefined) {
    values.push(excludeRoleId);
    conditions.push(`r.id <> $${values.length}`);
  }
  if (excludeUserId !== undefined) {
    values.push(excludeUserId);
    conditions.push(`u.id <> $${values.length}`);
  }
  if (excludeAssignment) {
    values.push(excludeAssignment.userId, excludeAssignment.roleId);
    conditions.push(`NOT (ur.user_id = $${values.length - 1} AND ur.role_id = $${values.length})`);
  }

  const result = await executor.query(
    `SELECT COUNT(DISTINCT u.id)::int AS total
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE ${conditions.join('\n       AND ')}`,
    values,
  );
  if (Number(result.rows[0]?.total) < 1) {
    throw Object.assign(new Error('At least one active administrator must remain.'), { status: 409 });
  }
}
