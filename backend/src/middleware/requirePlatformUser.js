import { pool } from '../db.js';
import { getMainRoleName, getRolePermissionPolicy, isCriticalPermission } from '../lib/rbac.js';
import { hashToken } from '../lib/security.js';
import { getCookieOptions } from '../lib/cookieOptions.js';
import { isTransientPostgresError } from '../lib/postgresRetry.js';

function normalizePermissionKeys(value) {
  if (Array.isArray(value)) return value.filter((permission) => typeof permission === 'string' && permission.trim());
  if (typeof value === 'string') return value.split(',').map((permission) => permission.trim()).filter(Boolean);
  return [];
}

const providerRoleHistoryTableCache = new WeakMap();

async function hasProviderRoleHistoryTable(database) {
  if (providerRoleHistoryTableCache.get(database) === true) return true;
  const result = await database.query(
    `SELECT to_regclass('public.provider_role_migration_history') IS NOT NULL AS history_table_exists`,
  );
  const rows = Array.isArray(result) ? (result[0] || []) : (result?.rows || []);
  const exists = Boolean(rows[0]?.history_table_exists);
  if (exists) providerRoleHistoryTableCache.set(database, true);
  return exists;
}

async function loadPlatformUser(req, { includeAdmins = false } = {}) {
  const database = req.app?.locals?.database || pool;
  if (req.app?.locals?.databaseDialect === 'postgres') {
    const historyTableExists = await hasProviderRoleHistoryTable(database);
    const vendorRoleHistory = historyTableExists
      ? `OR EXISTS (
           SELECT 1
           FROM provider_role_migration_history history
           JOIN roles legacy ON legacy.id = history.legacy_role_id
           WHERE history.user_id = u.id AND LOWER(legacy.name) = 'vendor'
         )`
      : '';
    const organizerRoleHistory = historyTableExists
      ? `OR EXISTS (
           SELECT 1
           FROM provider_role_migration_history history
           JOIN roles legacy ON legacy.id = history.legacy_role_id
           WHERE history.user_id = u.id
             AND LOWER(legacy.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer')
         )`
      : '';
    const directProviderCapability = historyTableExists
      ? `OR EXISTS (
           SELECT 1
           FROM user_roles assignment
           JOIN roles provider_assignment_role ON provider_assignment_role.id = assignment.role_id
           WHERE assignment.user_id = u.id
             AND LOWER(provider_assignment_role.name) = 'provider'
             AND (
               NOT EXISTS (
                 SELECT 1 FROM provider_role_migration_history history
                 WHERE history.user_id = u.id
               )
               OR EXISTS (
                 SELECT 1 FROM provider_role_migration_history history
                 WHERE history.user_id = u.id
                   AND history.provider_assignment_preexisting = TRUE
               )
             )
         )`
      : `OR EXISTS (
           SELECT 1
           FROM user_roles assignment
           JOIN roles provider_assignment_role ON provider_assignment_role.id = assignment.role_id
           WHERE assignment.user_id = u.id
             AND LOWER(provider_assignment_role.name) = 'provider'
         )`;
    const adminRoleFilter = includeAdmins ? '' : `AND NOT (
      r.is_admin = TRUE OR r.is_super_admin = TRUE OR r.main_role = 'admin'
      OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
    )`;
    const result = await database.query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.preferred_language, u.status, u.email_verified,
         u.registration_review_status,
         CASE
           WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR r.main_role = 'admin'
             OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
             THEN 'admin'
           WHEN r.main_role = 'provider'
             OR LOWER(TRIM(r.name)) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
             THEN 'provider'
           WHEN r.main_role = 'customer'
             OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest')
             THEN 'customer'
           ELSE LOWER(TRIM(r.name))
         END AS role,
         ARRAY_REMOVE(ARRAY_AGG(DISTINCT p.permission_key), NULL) AS permission_keys,
         (
           EXISTS (SELECT 1 FROM vendor_profiles vp WHERE vp.user_id = u.id)
           OR EXISTS (
             SELECT 1 FROM user_roles legacy_assignment
             JOIN roles legacy ON legacy.id = legacy_assignment.role_id
             WHERE legacy_assignment.user_id = u.id AND LOWER(legacy.name) = 'vendor'
           )
            ${vendorRoleHistory}
              ${directProviderCapability}
          ) AS is_vendor,
         (
           EXISTS (SELECT 1 FROM events e WHERE e.organizer_id = u.id)
           OR EXISTS (
             SELECT 1 FROM user_roles legacy_assignment
             JOIN roles legacy ON legacy.id = legacy_assignment.role_id
             WHERE legacy_assignment.user_id = u.id
               AND LOWER(legacy.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer')
           )
            ${organizerRoleHistory}
            ${directProviderCapability}
          ) AS is_organizer
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN role_permissions rp ON rp.role_id = r.id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.status = 'active'
         AND (u.registration_review_status IS NULL OR u.registration_review_status = 'approved')
         AND u.email_verified = TRUE
         AND r.is_active = TRUE ${adminRoleFilter}
       GROUP BY u.id, r.name, r.main_role, r.is_admin, r.is_super_admin
       ORDER BY CASE WHEN r.is_admin = TRUE OR r.is_super_admin = TRUE OR r.main_role = 'admin'
                         OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin') THEN 1
         WHEN r.main_role = 'provider'
              OR LOWER(TRIM(r.name)) IN ('provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor') THEN 2
         WHEN r.main_role = 'customer'
              OR LOWER(TRIM(r.name)) IN ('customer', 'visitor', 'guest') THEN 3 ELSE 4 END
       LIMIT 1`,
      [hashToken(req.cookies.platform_session)],
    );
    const rows = Array.isArray(result) ? (result[0] || []) : (result?.rows || []);
    const user = rows[0];
    if (!user) return null;

    const mainRole = getMainRoleName(user.role);
    const allowedPermissions = new Set(getRolePermissionPolicy(mainRole));
    const permissions = normalizePermissionKeys(user.permission_keys)
      .filter((permission) => allowedPermissions.has(permission) && !isCriticalPermission(permission));
    return { ...user, role: mainRole || user.role, name: user.full_name, permissions };
  }
  const adminRoleFilter = includeAdmins ? '' : 'AND r.is_admin = FALSE';
  const [rows] = await database.execute(
    `SELECT u.id, u.full_name, u.email, u.phone, u.preferred_language, u.status, u.email_verified,
       CASE
         WHEN r.is_admin = TRUE OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
           THEN 'admin'
         WHEN LOWER(r.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor', 'provider')
           THEN 'provider'
         WHEN LOWER(r.name) IN ('customer', 'visitor', 'guest')
           THEN 'customer'
         ELSE LOWER(r.name)
       END AS role,
       GROUP_CONCAT(DISTINCT p.permission_key ORDER BY p.permission_key SEPARATOR ',') AS permission_keys,
       (
         EXISTS (SELECT 1 FROM vendor_profiles vp WHERE vp.user_id = u.id)
         OR EXISTS (
           SELECT 1 FROM user_roles legacy_assignment
           JOIN roles legacy ON legacy.id = legacy_assignment.role_id
           WHERE legacy_assignment.user_id = u.id AND LOWER(legacy.name) = 'vendor'
         )
       ) AS is_vendor,
       (
         EXISTS (SELECT 1 FROM events e WHERE e.organizer_id = u.id)
         OR EXISTS (
           SELECT 1 FROM user_roles legacy_assignment
           JOIN roles legacy ON legacy.id = legacy_assignment.role_id
           WHERE legacy_assignment.user_id = u.id
             AND LOWER(legacy.name) IN ('organizer', 'event organizer', 'event_organizer', 'event-organizer')
         )
       ) AS is_organizer
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id
     WHERE s.token_hash = ? AND s.expires_at > NOW() AND u.status = 'active'
       AND u.email_verified = TRUE
       AND r.is_active = TRUE ${adminRoleFilter}
     GROUP BY u.id, u.full_name, u.email, u.phone, u.preferred_language, u.status, r.name, r.is_admin
     ORDER BY CASE WHEN r.is_admin = TRUE OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin') THEN 1
       WHEN LOWER(r.name) IN ('provider', 'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor') THEN 2
       WHEN LOWER(r.name) IN ('customer', 'visitor', 'guest') THEN 3 ELSE 4 END
     LIMIT 1`,
    [hashToken(req.cookies.platform_session)],
  );
  const user = rows[0];
  if (!user) return null;

  const allowedPermissions = new Set(getRolePermissionPolicy(user.role));
  const permissions = (user.permission_keys || '')
    .split(',')
    .filter((permission) => permission && allowedPermissions.has(permission) && !isCriticalPermission(permission));
  const mainRole = getMainRoleName(user.role);
  return { ...user, role: mainRole || user.role, name: user.full_name, permissions };
}

function clearPlatformCookie(res) {
  res.clearCookie('platform_session', getCookieOptions());
}

export async function requirePlatformUser(req, res, next) {
  if (!req.cookies?.platform_session) return res.status(401).json({ message: 'Unauthorized' });
  if (req.platformUser?.id && req.platformUser.role !== 'admin') {
    if (req.platformUser.email_verified === false) {
      return res.status(403).json({ message: 'Verify your email address before accessing this feature.' });
    }
    return next();
  }

  try {
    const user = await loadPlatformUser(req);
    if (!user) {
      clearPlatformCookie(res);
      return res.status(401).json({ message: 'Unauthorized' });
    }
    req.platformUser = user;
    req.user = user;
    req.permissions = user.permissions;
    return next();
  } catch (error) {
    if (isTransientPostgresError(error)) return next(error);
    return next(error);
  }
}

export function optionalPlatformUser(req, res, next) {
  if (!req.cookies?.platform_session) {
    req.platformUser = null;
    return next();
  }
  loadPlatformUser(req, { includeAdmins: true })
    .then((user) => {
      if (!user) {
        clearPlatformCookie(res);
        return res.status(401).json({ message: 'Unauthorized' });
      }
      req.platformUser = user;
      return next();
    })
    .catch((error) => {
      if (isTransientPostgresError(error)) return next(error);
      return next(error);
    });
}

export function requirePlatformRole(...allowedRoles) {
  return (req, res, next) => requirePlatformUser(req, res, (error) => {
    if (error) return next(error);
    if (res.headersSent) return;
    const role = String(req.platformUser.role || '').trim().toLowerCase();
    const mainRole = getMainRoleName(role);
    const allowed = allowedRoles.includes(role) || allowedRoles.includes(mainRole);
    if (!allowed) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    next();
  });
}

const providerCapabilityFields = Object.freeze({
  events: 'is_organizer',
  services: 'is_vendor',
});

export function requireProviderCapability(capability) {
  const field = providerCapabilityFields[capability];
  if (!field) throw new TypeError(`Unsupported provider capability: ${capability}`);
  return (req, res, next) => requirePlatformUser(req, res, (error) => {
    if (error) return next(error);
    if (res.headersSent) return;
    if (getMainRoleName(req.platformUser?.role) !== 'provider' || !req.platformUser[field]) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    next();
  });
}

export function requirePlatformRoleOrProviderCapability(role, capability) {
  const field = providerCapabilityFields[capability];
  if (!['admin', 'customer', 'provider'].includes(role) || !field) {
    throw new TypeError('A canonical platform role and provider capability are required.');
  }
  return (req, res, next) => requirePlatformUser(req, res, (error) => {
    if (error) return next(error);
    if (res.headersSent) return;
    const mainRole = getMainRoleName(req.platformUser?.role);
    if (mainRole !== role
      && !(mainRole === 'provider' && req.platformUser[field])) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    next();
  });
}
