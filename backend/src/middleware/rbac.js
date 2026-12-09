import { pool } from '../db.js';
import {
  getModuleLockState,
  getRolePermissionPolicy,
  getSystemLockState,
  hasPermission,
  isCriticalPermission,
  normalizePermissionKeys,
} from '../lib/rbac.js';
import { loadSystemSettings, updateSystemSettingsCache } from '../lib/systemSettings.js';

const pendingPlatformSettingsLoads = new WeakMap();

export async function getEffectiveUserPermissions(userId, database = pool) {
  if (!userId) return [];
  const [rows] = await database.execute(
    `SELECT DISTINCT p.permission_key, r.name AS role_name
     FROM user_roles ur
     JOIN roles r ON r.id = ur.role_id
     JOIN role_permissions rp ON rp.role_id = r.id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE ur.user_id = ? AND r.is_active = TRUE`,
    [userId]
  );
  const allowed = new Set(rows.flatMap((row) => getRolePermissionPolicy(row.role_name)));
  return normalizePermissionKeys(rows.map((row) => row.permission_key)
    .filter((permissionKey) => allowed.has(permissionKey) && !isCriticalPermission(permissionKey)));
}

export function requirePermission(requiredPermission) {
  return async (req, res, next) => {
    const permissions = normalizePermissionKeys(
      req.user?.permissions
      ?? req.platformUser?.permissions
      ?? req.admin?.permissions
      ?? req.permissions
      ?? [],
    );
    if (!hasPermission(permissions, requiredPermission)) {
      return res.status(403).json({ error: 'Access denied. The required permission is not assigned to this account.' });
    }
    next();
  };
}

export function requireModuleUnlocked(moduleKey) {
  return (req, res, next) => {
    const locks = req.app.locals?.moduleLocks || {};
    const state = getModuleLockState(locks, moduleKey);
    if (state.locked) {
      return res.status(423).json({ error: 'This module is temporarily locked by an administrator.' });
    }
    next();
  };
}

export async function requirePlatformAvailable(req, res, next) {
  const routePath = `${req.baseUrl || ''}${req.path || ''}`
    .split('?')[0]
    .replace(/^\/api(?=\/|$)/, '');
  if ([
    '/logout',
    '/availability',
    '/providers',
    '/platform/logout',
    '/platform/availability',
    '/platform/providers',
    '/platform/oauth/providers',
  ].includes(routePath)) return next();
  try {
    const now = Date.now();
    let settings = req.app.locals?.platformSettingsCache;
    if (!settings || settings.expiresAt <= now) {
      const app = req.app;
      let pendingLoad = pendingPlatformSettingsLoads.get(app);
      if (!pendingLoad) {
        const database = app.locals?.database || pool;
        pendingLoad = loadSystemSettings(database, [
          'platform_status',
          'maintenance_mode',
          'maintenance_enabled',
          'maintenance_start_at',
          'maintenance_end_at',
          'maintenance_message',
        ])
          .then((values) => {
            updateSystemSettingsCache(app, values);
            return app.locals.platformSettingsCache;
          });
        pendingPlatformSettingsLoads.set(app, pendingLoad);
      }
      try {
        settings = await pendingLoad;
      } finally {
        if (pendingPlatformSettingsLoads.get(app) === pendingLoad) {
          pendingPlatformSettingsLoads.delete(app);
        }
      }
    }

    const maintenance = req.maintenanceSnapshot;
    const values = { ...settings.values };
    if (maintenance?.available && maintenance.enabled && !maintenance.active) {
      values.maintenance_mode = false;
      if (values.platform_status === 'maintenance') values.platform_status = 'open';
    }
    const state = getSystemLockState(values);
    if (state.locked) {
      const message = maintenance?.message || values.maintenance_message || 'The platform is temporarily unavailable.';
      return res.status(503).json({ error: state.reason || 'Platform unavailable', message });
    }
    next();
  } catch (error) {
    const code = error?.code || error?.name || 'ERROR';
    console.error(`Platform availability settings unavailable; allowing API traffic [${code}].`);
    next();
  }
}
