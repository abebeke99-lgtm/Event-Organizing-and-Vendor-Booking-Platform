const ADMIN_PERMISSION_SET = Object.freeze([
  'admin:*',
  'dashboard.view', 'dashboard.analytics', 'dashboard.reports', 'dashboard.export',
  'users.view', 'users.create', 'users.edit', 'users.delete', 'users.activate', 'users.deactivate', 'users.suspend', 'users.restore', 'users.assign_role', 'users.manage_permissions',
  'roles.view', 'roles.create', 'roles.edit', 'roles.delete', 'roles.activate', 'roles.deactivate', 'roles.assign_permissions', 'roles.view_history',
  'permissions.view', 'permissions.create', 'permissions.edit', 'permissions.delete', 'permissions.assign', 'permissions.revoke',
  'events.view', 'events.create', 'events.edit', 'events.delete', 'events.publish', 'events.unpublish', 'events.approve', 'events.reject', 'events.manage_all',
  'vendors.view', 'vendors.create', 'vendors.edit', 'vendors.delete', 'vendors.verify', 'vendors.reject', 'vendors.suspend', 'vendors.restore',
  'services.view', 'services.create', 'services.edit', 'services.delete', 'services.approve', 'services.reject', 'services.publish',
  'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.approve', 'bookings.reject', 'bookings.manage_status', 'bookings.view_all', 'bookings.manage', 'bookings.moderate', 'bookings.export',
  'quotations.view', 'quotations.create', 'quotations.edit', 'quotations.approve', 'quotations.reject', 'quotations.manage',
  'payments.view', 'payments.process', 'payments.refund', 'payments.manage', 'payments.export', 'payments.reports',
  'loyalty.view', 'loyalty.create', 'loyalty.edit', 'loyalty.adjust',
  'categories.view', 'categories.create', 'categories.edit', 'categories.delete',
  'content.view', 'content.create', 'content.edit', 'content.delete', 'content.publish', 'content.manage',
  'messages.view', 'messages.send', 'messages.delete', 'notifications.view', 'notifications.manage',
  'profile.view', 'profile.edit',
  'reviews.view', 'reviews.create', 'reviews.edit', 'reviews.delete', 'reviews.moderate',
  'reports.view', 'reports.generate', 'reports.export',
  'settings.view', 'settings.edit', 'system.manage', 'system.security', 'audit_logs.view', 'audit_logs.export',
  'system.settings.manage', 'system.modules.manage', 'system.security.manage', 'users.manage', 'users.lock', 'roles.manage', 'roles.permissions.manage', 'vendors.manage', 'complaints.manage', 'notifications.manage', 'reports.view'
]);

const PROVIDER_PERMISSION_SET = Object.freeze([
  'dashboard.view', 'dashboard.analytics', 'dashboard.reports',
  'events.view', 'events.create', 'events.edit', 'events.publish', 'events.unpublish', 'events.manage_own', 'events.view_own',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own', 'bookings.manage_status', 'bookings.accept_own',
  'vendors.view', 'vendors.view_own', 'vendors.manage_own', 'vendors.edit',
  'services.view', 'services.create', 'services.edit', 'services.publish', 'services.manage_own',
  'quotes.manage_own', 'payments.view_own', 'reviews.view_own',
  'favorites.manage_own', 'profile.view', 'profile.edit',
  'notifications.view_own', 'messages.view', 'messages.send', 'posts.manage_own',
  'support.tickets.view_own', 'support.tickets.create_own', 'support.tickets.reply_own',
]);

const CUSTOMER_PERMISSION_SET = Object.freeze([
  'dashboard.view',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
  'vendors.view', 'events.view_own', 'events.create_own', 'events.manage_own',
  'payments.view_own', 'favorites.manage_own', 'messages.view_own', 'notifications.view_own',
  'support.tickets.view_own', 'support.tickets.create_own', 'support.tickets.reply_own',
  'reviews.create', 'reviews.view', 'reviews.edit', 'reviews.delete'
]);

export const ROLE_PERMISSION_MATRIX = Object.freeze({
  admin: [...ADMIN_PERMISSION_SET],
  provider: [...PROVIDER_PERMISSION_SET],
  customer: [...CUSTOMER_PERMISSION_SET],
});

export const DEFAULT_SYSTEM_ROLES = Object.freeze(['admin', 'provider', 'customer']);
export const ASSIGNABLE_PLATFORM_ROLES = Object.freeze(['provider', 'customer']);

export const CRITICAL_PERMISSION_KEYS = Object.freeze([
  'admin:*',
  'roles.manage',
  'roles.permissions.manage',
  'system.settings.manage',
  'system.modules.manage',
  'system.security.manage',
  'users.manage',
  'users.lock',
  'payments.manage',
  'payments.refund',
  'payments.export',
  'bookings.export',
  'reports.export',
]);

export function getMainRoleName(roleName) {
  const normalizedRole = String(roleName ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (['admin', 'administrator', 'super administrator', 'super admin'].includes(normalizedRole)) return 'admin';
  if (['organizer', 'event organizer', 'vendor', 'provider'].includes(normalizedRole)) return 'provider';
  if (['customer', 'visitor', 'guest'].includes(normalizedRole)) return 'customer';
  return null;
}

function normalizePermissionToken(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/:/g, '.').replace(/\.+/g, '.');
}

export function getRolePermissionPolicy(roleName) {
  const mainRole = getMainRoleName(roleName);
  return mainRole && Object.hasOwn(ROLE_PERMISSION_MATRIX, mainRole)
    ? ROLE_PERMISSION_MATRIX[mainRole]
    : [];
}

export function isCriticalPermission(permissionKey) {
  const normalized = normalizePermissionToken(permissionKey);
  const safetySet = new Set(CRITICAL_PERMISSION_KEYS.map((key) => normalizePermissionToken(key)));
  return safetySet.has(normalized)
    || /^system\./i.test(normalized)
    || /^roles\./i.test(normalized)
    || /\.(?:export|refund|delete|manage|security)$/i.test(normalized)
    || normalized === 'admin.*';
}

export function describePermission(permissionKey) {
  const normalized = normalizePermissionToken(permissionKey);
  if (!normalized) return { module: '', action: 'manage' };
  if (normalized === 'admin.*' || normalized === 'admin:*') {
    return { module: 'admin', action: 'all' };
  }
  const separator = normalized.lastIndexOf('.');
  if (separator < 1) {
    return { module: normalized, action: 'manage' };
  }
  return { module: normalized.slice(0, separator), action: normalized.slice(separator + 1) };
}

export function normalizePermissionKeys(permissionKeys = []) {
  const entries = new Map();
  const candidateValues = Array.isArray(permissionKeys)
    ? permissionKeys
    : typeof permissionKeys === 'string'
      ? permissionKeys.split(',')
      : [];

  for (const entry of candidateValues) {
    const values = Array.isArray(entry) ? entry : [entry];
    for (const item of values) {
      const normalized = String(item ?? '').trim();
      if (!normalized) continue;
      const token = normalizePermissionToken(normalized);
      if (token) entries.set(token, token);
    }
  }

  return [...entries.values()];
}

export function hasPermission(permissionSet = [], requiredPermission = '') {
  const permissions = normalizePermissionKeys(permissionSet).map((value) => normalizePermissionToken(value));
  const permission = normalizePermissionToken(requiredPermission);

  if (!permission) return permissions.length > 0;
  if (permissions.includes('*')) return true;
  if (permissions.includes('admin.*') || permissions.includes('admin:*')) return true;
  if (permissions.includes(permission)) return true;

  const legacyPermissionAliases = {
    'bookings.moderate': ['bookings.approve', 'bookings.manage'],
    'contact.manage': ['messages.send'],
    'contact.view': ['messages.view'],
    'categories.create': ['events.create', 'events.manage'],
    'categories.delete': ['events.delete', 'events.manage'],
    'categories.edit': ['events.edit', 'events.manage'],
    'categories.view': ['events.view'],
    'complaints.manage': ['contact.manage'],
    'content.manage': ['posts.manage'],
    'payments.refund': ['payments.approve', 'payments.manage'],
    'payments.create': ['payments.manage'],
    'payments.edit': ['payments.manage'],
    'payments.delete': ['payments.manage'],
    'posts.create': ['content.create'],
    'posts.delete': ['content.delete'],
    'posts.edit': ['content.edit'],
    'posts.manage': ['content.manage'],
    'posts.publish': ['content.publish', 'posts.approve'],
    'posts.view': ['content.view'],
    'reviews.view': ['posts.view', 'reviews.moderate'],
    'reviews.moderate': ['posts.approve', 'posts.manage'],
    'roles.permissions.manage': ['roles.manage'],
    'system.modules.manage': ['settings.manage'],
    'system.settings.manage': ['settings.manage'],
    'settings.manage': ['system.settings.manage', 'settings.edit'],
    'users.activate': ['users.edit', 'users.manage'],
    'users.assign_role': ['users.manage'],
    'users.deactivate': ['users.edit', 'users.manage'],
    'vendors.verify': ['vendors.approve', 'vendors.manage'],
    'vendors.approve': ['vendors.verify', 'vendors.manage'],
    'notifications.view': ['notifications.manage'],
  };
  if (legacyPermissionAliases[permission]?.some((alias) => permissions.includes(alias))) {
    return true;
  }

  const rawPermission = String(requiredPermission ?? '').trim();
  const aliasMatch = permissions.some((key) => key === normalizePermissionToken(rawPermission)
    || key === normalizePermissionToken(rawPermission.replace(/\./g, ':'))
    || key === rawPermission);
  if (aliasMatch) return true;

  const modulePrefix = permission.split('.')[0];
  const moduleWildcard = `${modulePrefix}.*`;
  const moduleWildcardColon = `${modulePrefix}:*`;
  if (permissions.includes(moduleWildcard) || permissions.includes(moduleWildcardColon)) return true;

  return false;
}

export function getAdminRequestPermission(req) {
  const pathname = String(req.originalUrl || req.path || '')
    .split('?')[0]
    .replace(/^\/api\/admin(?=\/|$)/, '') || '/';
  const method = String(req.method || 'GET').toUpperCase();
  if (/^\/(?:api\/)?users\/me\/avatar(?:\/|$)/.test(pathname)) {
    return method === 'GET' || method === 'HEAD' ? 'profile.view' : 'profile.edit';
  }
  if (pathname === '/system-info' || pathname === '/system/status' || pathname === '/system/database') {
    return 'system.settings.manage';
  }
  if (/^\/integrations(?:\/|$)/.test(pathname)) return 'system.settings.manage';
  if (/^\/backups(?:\/|$)/.test(pathname)) return 'system.backups.manage';
  if (/^\/settings\/(?:defaults|general|logo|office-location|maintenance|notifications|reset)(?:\/|$)/.test(pathname)) return 'system.settings.manage';
  if (/^\/settings\/security(?:\/|$)/.test(pathname)) return 'system.security.manage';
  const actionFor = (module) => {
    if (/\/export(?:\/|$)/i.test(pathname)) return `${module}.export`;
    if (/\/(?:status|moderation|decision|verify|approve)(?:\/|$)/i.test(pathname)) {
      return `${module}.approve`;
    }
    if (method === 'GET' || method === 'HEAD') return `${module}.view`;
    if (method === 'POST') return `${module}.create`;
    if (method === 'DELETE') return `${module}.delete`;
    if (method === 'PUT' || method === 'PATCH') return `${module}.edit`;
    return `${module}.manage`;
  };

  if (pathname === '/rbac/matrix') return 'roles.view';
  if (/^\/roles\/\d+\/permissions(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'roles.view' : 'roles.manage';
  }
  if (/^\/roles\/\d+\/users(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'roles.view' : 'users.manage';
  }
  if (/^\/roles\/assignable-users(?:\/|$)/.test(pathname)) return 'users.manage';
  if (/^\/roles(?:\/|$)/.test(pathname) || pathname === '/permissions') {
    if (pathname === '/roles' || pathname === '/roles/') {
      if (method === 'GET') return 'roles.view';
      if (method === 'POST') return 'roles.create';
    }
    if (/^\/roles\/\d+\/status$/.test(pathname)) return 'roles.edit';
    if (/^\/roles\/\d+$/.test(pathname)) {
      if (method === 'PATCH' || method === 'PUT') return 'roles.edit';
      if (method === 'DELETE') return 'roles.delete';
      return 'roles.view';
    }
    return method === 'GET' ? 'roles.view' : 'roles.manage';
  }
  if (/^\/users\/export(?:\/|$)/.test(pathname)) return 'users.export';
  if (/^\/users\/\d+\/(?:activity|profile-photo)(?:\/|$)/.test(pathname)) return 'users.view';
  if (/^\/users\/\d+\/role$/.test(pathname)) return 'users.manage';
  if (/^\/users\/\d+\/status$/.test(pathname)) return 'users.edit';
  if (/^\/users\/\d+\/(?:resend-invite|password-reset)$/.test(pathname)) return 'users.edit';
  if (/^\/users(?:\/|$)/.test(pathname)) return actionFor('users');
  if (/^\/dashboard(?:\/|$)/.test(pathname)) return 'dashboard.view';
  if (/^\/reports(?:\/|$)/.test(pathname)) return actionFor('reports');
  if (/^\/financial(?:\/|$)/.test(pathname)) return 'payments.reports';
  if (/^\/loyalty-customers\/\d+\/adjustments$/.test(pathname)) return 'loyalty.adjust';
  if (/^\/loyalty-(?:programs|customers)(?:\/|$)/.test(pathname)) return actionFor('loyalty');
  if (/^\/audit-logs(?:\/|$)/.test(pathname)) return actionFor('audit_logs');
  if (/^\/settings(?:\/|$)/.test(pathname) || /^\/security(?:\/|$)/.test(pathname)
    || /^\/location(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'settings.view' : 'settings.manage';
  }
  if (/^\/profile(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'profile.view' : 'profile.edit';
  }
  if (/^\/vendor-verification(?:\/|$)/.test(pathname)) return 'vendors.approve';
  if (/^\/vendors(?:\/|$)/.test(pathname)) {
    if (/\/featured(?:\/|$)/.test(pathname)) return 'vendors.approve';
    return actionFor('vendors');
  }
  if (/^\/services(?:\/|$)/.test(pathname)) {
    if (method === 'POST' && /^\/services\/\d+\/(?:approve|reconsider)$/.test(pathname)) return 'services.approve';
    if (method === 'POST' && /^\/services\/\d+\/reject$/.test(pathname)) return 'services.reject';
    if (method === 'PATCH' && /^\/services\/\d+\/featured$/.test(pathname)) return 'services.publish';
    return actionFor('services');
  }
  if (/^\/(?:service-)?categories(?:\/|$)/.test(pathname)) {
    if (/^\/(?:service-)?categories\/\d+\/status$/.test(pathname)) return 'categories.edit';
    if (/^\/(?:service-)?categories\/\d+\/image(?:\/|$)/.test(pathname)) {
      return method === 'GET' ? 'categories.view' : 'categories.edit';
    }
    if (/^\/(?:service-)?categories\/\d+\/history(?:\/|$)/.test(pathname)) return 'categories.view';
    return actionFor('categories');
  }
  if (/^\/events(?:\/|$)/.test(pathname) || /^\/event-package-requests(?:\/|$)/.test(pathname)) {
    return actionFor('events');
  }
  if (/^\/bookings\/export(?:\/|$)/.test(pathname)) return 'bookings.export';
  if (/^\/bookings(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'bookings.view' : 'bookings.manage';
  }
  if (/^\/payments(?:\/|$)/.test(pathname) || /^\/refunds(?:\/|$)/.test(pathname)) {
    if (/^\/payments\/report(?:\/|$)/.test(pathname)) return 'reports.view';
    if (/^\/refunds\/\d+\/decision$/.test(pathname)) return 'payments.refund';
    return actionFor('payments');
  }
  if (/^\/(?:api\/)?bank-transfers(?:\/|$)/.test(pathname)) {
    if (/\/export(?:\/|$)/.test(pathname)) return 'payments.export';
    if (/\/accounts\/summary$/.test(pathname)) return 'payments.reports';
    if (/\/\d+\/decision$/.test(pathname)) return 'payments.process';
    if (method === 'POST') return 'payments.manage';
    if (method === 'PATCH' || method === 'PUT' || method === 'DELETE') return 'payments.manage';
    return 'payments.view';
  }
  if (/^\/notifications(?:\/|$)/.test(pathname)) {
    if (pathname === '/notifications/management' && method === 'GET') return 'notifications.view';
    if (/^\/notifications\/(?:recipients|campaigns)(?:\/|$)/.test(pathname)) return 'notifications.manage';
    if (/\/(?:read|read-all|retry)(?:\/|$)/.test(pathname)) return 'notifications.manage';
    return method === 'GET' ? 'notifications.view' : 'notifications.manage';
  }
  if (/^\/contact(?:\/|$)/.test(pathname) || /^\/messages(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'contact.view' : 'contact.manage';
  }
  if (/^\/posts\/\d+\/(?:publish|archive)$/.test(pathname)) return 'posts.publish';
  if (/^\/homepage-content\/\d+\/status$/.test(pathname)) return 'posts.publish';
  if (/^\/(?:posts|homepage-content|hero-slides|about)(?:\/|$)/.test(pathname)) {
    return actionFor('posts');
  }
  if (/^\/(?:reviews|complaints)(?:\/|$)/.test(pathname)) {
    if (/^\/complaints(?:\/|$)/.test(pathname)) return method === 'GET' ? 'contact.view' : 'contact.manage';
    return method === 'GET' ? 'reviews.view' : 'reviews.moderate';
  }
  if (/^\/content-categories(?:\/|$)/.test(pathname)) {
    if (/^\/content-categories\/\d+\/status$/.test(pathname)) return 'posts.edit';
    return actionFor('posts');
  }
  if (/^\/content-management(?:\/|$)/.test(pathname)) return 'posts.view';
  return null;
}

export function getAdminRoutesWithoutPermissionPolicies(adminRouters = []) {
  const missingPolicies = new Map();
  const joinPath = (prefix, suffix) => (
    `${prefix.replace(/\/+$/, '')}/${suffix.replace(/^\/+/, '')}`.replace(/\/+/g, '/')
  );
  const nestedMountPath = (layer) => {
    if (layer.regexp?.fast_slash) return '';
    if (layer.keys?.length) return null;
    const source = layer.regexp?.source || '';
    const lookaheadIndex = source.indexOf('(?=');
    if (!source.startsWith('^') || lookaheadIndex < 0) return null;
    let prefix = source.slice(1, lookaheadIndex);
    if (prefix.endsWith('\\/?')) prefix = prefix.slice(0, -3);
    return prefix.replace(/\\(.)/g, '$1');
  };
  const inspectRouter = (router, mountPath) => {
    if (!Array.isArray(router?.stack)) return;
    for (const layer of router.stack) {
      const route = layer.route;
      if (route) {
        const paths = Array.isArray(route.path) ? route.path : [route.path];
        const methods = Object.entries(route.methods || {})
          .filter(([, enabled]) => enabled)
          .map(([method]) => method.toUpperCase());
        for (const routePath of paths) {
          const pathPattern = typeof routePath === 'string'
            ? joinPath(mountPath, routePath)
            : `${mountPath}/[unresolved-route-pattern]`;
          const policyPath = pathPattern.replace(/:[^/]+/g, '1');
          for (const method of methods) {
            if (getAdminRequestPermission({ method, originalUrl: policyPath })) continue;
            missingPolicies.set(`${method} ${pathPattern}`, { method, path: pathPattern });
          }
        }
      } else if (Array.isArray(layer.handle?.stack)) {
        const prefix = nestedMountPath(layer);
        const childPath = prefix === null
          ? `${mountPath}/[unresolved-nested-router]`
          : joinPath(mountPath, prefix);
        if (prefix === null) {
          missingPolicies.set(`* ${childPath}`, { method: '*', path: childPath });
        } else {
          inspectRouter(layer.handle, childPath);
        }
      }
    }
  };
  for (const { mountPath = '/api/admin', router } of adminRouters) {
    inspectRouter(router, mountPath);
  }
  return [...missingPolicies.values()].sort((left, right) => (
    left.path.localeCompare(right.path) || left.method.localeCompare(right.method)
  ));
}

export function requireAdminRequestPermission(req, res, next) {
  if (req.admin?.is_super_admin) return next();
  const requiredPermission = getAdminRequestPermission(req);
  if (!requiredPermission) {
    const message = process.env.NODE_ENV === 'production'
      ? 'Access denied.'
      : 'Access denied. No permission policy is configured for this endpoint.';
    return res.status(403).json({ message, requiredPermission: null });
  }
  const permissions = normalizePermissionKeys(
    req.user?.permissions ?? req.permissions ?? req.admin?.permissions ?? [],
  );
  if (!hasPermission(permissions, requiredPermission)) {
    return res.status(403).json({ message: 'Access denied.', requiredPermission });
  }
  return next();
}

export function getSystemLockState(systemSettings = {}) {
  const platformStatus = String(systemSettings.platform_status ?? systemSettings.system_status ?? '').trim().toLowerCase();
  const maintenanceMode = [true, 'true', '1', 'yes', 'on'].includes(systemSettings.maintenance_mode ?? systemSettings.maintenance ?? false) || String(systemSettings.maintenance_mode ?? systemSettings.maintenance ?? '').trim().toLowerCase() === 'true';

  if (maintenanceMode) {
    return { locked: true, reason: 'Platform maintenance' };
  }

  if (platformStatus === 'locked') {
    return { locked: true, reason: 'Platform lock' };
  }

  if (platformStatus === 'maintenance') {
    return { locked: true, reason: 'Platform maintenance' };
  }

  return { locked: false, reason: null };
}

export function getModuleLockState(moduleLocks = {}, moduleKey = '') {
  const key = String(moduleKey ?? '').trim().toLowerCase();
  if (!key) return { locked: false, reason: null };

  const candidates = [
    moduleLocks[key],
    moduleLocks[`${key}_lock`],
    moduleLocks[`${key}.locked`],
    moduleLocks[`${key}.lock`],
    moduleLocks[`${key}_locked`],
  ];

  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const value = String(candidate).trim().toLowerCase();
    if (['true', '1', 'yes', 'on', 'locked'].includes(value)) {
      return { locked: true, reason: 'Module locked by administrator' };
    }
    if (['false', '0', 'no', 'off', 'unlocked'].includes(value)) {
      return { locked: false, reason: null };
    }
  }

  return { locked: false, reason: null };
}

export function getRolePermissionMatrix() {
  return structuredClone(ROLE_PERMISSION_MATRIX);
}
