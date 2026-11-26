const ADMIN_PERMISSION_SET = Object.freeze([
  'admin:*',
  'dashboard.view', 'dashboard.analytics', 'dashboard.reports', 'dashboard.export',
  'users.view', 'users.create', 'users.edit', 'users.delete', 'users.activate', 'users.deactivate', 'users.suspend', 'users.restore', 'users.assign_role', 'users.manage_permissions',
  'roles.view', 'roles.create', 'roles.edit', 'roles.delete', 'roles.activate', 'roles.deactivate', 'roles.assign_permissions', 'roles.view_history',
  'permissions.view', 'permissions.create', 'permissions.edit', 'permissions.delete', 'permissions.assign', 'permissions.revoke',
  'events.view', 'events.create', 'events.edit', 'events.delete', 'events.publish', 'events.unpublish', 'events.approve', 'events.reject', 'events.manage_all',
  'vendors.view', 'vendors.create', 'vendors.edit', 'vendors.delete', 'vendors.verify', 'vendors.reject', 'vendors.suspend', 'vendors.restore',
  'services.view', 'services.create', 'services.edit', 'services.delete', 'services.approve', 'services.reject', 'services.publish',
  'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.approve', 'bookings.reject', 'bookings.manage_status', 'bookings.view_all', 'bookings.manage', 'bookings.moderate',
  'quotations.view', 'quotations.create', 'quotations.edit', 'quotations.approve', 'quotations.reject', 'quotations.manage',
  'payments.view', 'payments.process', 'payments.refund', 'payments.manage', 'payments.export', 'payments.reports',
  'categories.view', 'categories.create', 'categories.edit', 'categories.delete',
  'content.view', 'content.create', 'content.edit', 'content.delete', 'content.publish', 'content.manage',
  'messages.view', 'messages.send', 'messages.delete', 'notifications.view', 'notifications.manage',
  'reviews.view', 'reviews.create', 'reviews.edit', 'reviews.delete', 'reviews.moderate',
  'reports.view', 'reports.generate', 'reports.export',
  'settings.view', 'settings.edit', 'system.manage', 'system.security', 'audit_logs.view', 'audit_logs.export',
  'system.settings.manage', 'system.modules.manage', 'system.security.manage', 'users.manage', 'users.lock', 'roles.manage', 'roles.permissions.manage', 'vendors.manage', 'complaints.manage', 'notifications.manage', 'reports.view'
]);

const ORGANIZER_PERMISSION_SET = Object.freeze([
  'dashboard.view', 'dashboard.analytics',
  'events.view', 'events.create', 'events.edit', 'events.delete', 'events.publish', 'events.unpublish', 'events.manage_own', 'events.view_own',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own', 'bookings.manage_status',
  'vendors.view', 'quotes.manage_own', 'notifications.view_own', 'payments.view_own',
  'messages.view', 'messages.send'
]);

const VENDOR_PERMISSION_SET = Object.freeze([
  'dashboard.view',
  'vendors.view', 'vendors.view_own', 'vendors.manage_own', 'vendors.edit',
  'services.view', 'services.create', 'services.edit', 'services.delete', 'services.publish', 'services.manage_own',
  'bookings.view_own', 'bookings.accept_own', 'bookings.manage_status',
  'payments.view_own', 'reviews.view_own', 'notifications.view_own', 'messages.view'
]);

const CUSTOMER_PERMISSION_SET = Object.freeze([
  'dashboard.view',
  'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
  'vendors.view', 'events.view_own', 'payments.view_own', 'favorites.manage_own', 'messages.view_own', 'notifications.view_own',
  'reviews.create', 'reviews.view'
]);

const VISITOR_PERMISSION_SET = Object.freeze(['dashboard.view']);

export const ROLE_PERMISSION_MATRIX = Object.freeze({
  admin: [...ADMIN_PERMISSION_SET],
  administrator: [...ADMIN_PERMISSION_SET],
  organizer: [...ORGANIZER_PERMISSION_SET],
  vendor: [...VENDOR_PERMISSION_SET],
  customer: [...CUSTOMER_PERMISSION_SET],
  visitor: [...VISITOR_PERMISSION_SET],
  guest: [...VISITOR_PERMISSION_SET],
});

export const DEFAULT_SYSTEM_ROLES = Object.freeze(['administrator', 'organizer', 'vendor', 'customer', 'visitor']);
export const ASSIGNABLE_PLATFORM_ROLES = Object.freeze(['organizer', 'vendor', 'customer']);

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

function normalizePermissionToken(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/:/g, '.').replace(/\.+/g, '.');
}

export function getRolePermissionPolicy(roleName) {
  const normalizedRole = String(roleName ?? '').trim().toLowerCase();
  const alias = normalizedRole === 'administrator' ? 'admin' : normalizedRole === 'guest' ? 'visitor' : normalizedRole;
  return Object.hasOwn(ROLE_PERMISSION_MATRIX, alias)
    ? ROLE_PERMISSION_MATRIX[alias]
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
    return { module: 'administrator', action: 'all' };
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
    'categories.create': ['events.create', 'events.manage'],
    'categories.delete': ['events.delete', 'events.manage'],
    'categories.edit': ['events.edit', 'events.manage'],
    'categories.view': ['events.view'],
    'complaints.manage': ['contact.manage'],
    'content.manage': ['posts.manage'],
    'payments.refund': ['payments.approve', 'payments.manage'],
    'reviews.view': ['posts.view'],
    'reviews.moderate': ['posts.approve', 'posts.manage'],
    'roles.permissions.manage': ['roles.manage'],
    'system.modules.manage': ['settings.manage'],
    'system.settings.manage': ['settings.manage'],
    'users.activate': ['users.edit', 'users.manage'],
    'users.assign_role': ['users.manage'],
    'users.deactivate': ['users.edit', 'users.manage'],
    'vendors.verify': ['vendors.approve', 'vendors.manage'],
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
  if (/^\/users\/\d+\/resend-invite$/.test(pathname)) return 'users.edit';
  if (/^\/users(?:\/|$)/.test(pathname)) return actionFor('users');
  if (/^\/dashboard(?:\/|$)/.test(pathname)) return 'dashboard.view';
  if (/^\/reports(?:\/|$)/.test(pathname)) return actionFor('reports');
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
  if (/^\/categories\/\d+\/status$/.test(pathname)) return 'events.edit';
  if (/^\/categories\/\d+\/image(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'events.view' : 'events.edit';
  }
  if (/^\/events(?:\/|$)/.test(pathname) || /^\/categories(?:\/|$)/.test(pathname)
    || /^\/event-package-requests(?:\/|$)/.test(pathname)) {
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
  if (/^\/notifications(?:\/|$)/.test(pathname)) {
    if (/\/(?:read|read-all|retry)(?:\/|$)/.test(pathname)) return 'notifications.manage';
    return method === 'GET' ? 'notifications.view' : 'notifications.manage';
  }
  if (/^\/contact(?:\/|$)/.test(pathname) || /^\/messages(?:\/|$)/.test(pathname)) {
    return method === 'GET' ? 'contact.view' : 'contact.manage';
  }
  if (/^\/(?:posts|homepage-content|hero-slides|about)(?:\/|$)/.test(pathname)) {
    return actionFor('posts');
  }
  if (/^\/(?:reviews|complaints)(?:\/|$)/.test(pathname)) {
    if (/^\/complaints(?:\/|$)/.test(pathname)) return method === 'GET' ? 'contact.view' : 'contact.manage';
    return method === 'GET' ? 'reviews.view' : 'reviews.moderate';
  }
  return null;
}

export function requireAdminRequestPermission(req, res, next) {
  if (req.admin?.is_super_admin) return next();
  const requiredPermission = getAdminRequestPermission(req);
  if (!requiredPermission) {
    return res.status(403).json({ error: 'Access denied. No permission policy is configured for this endpoint.' });
  }
  const permissions = normalizePermissionKeys(
    req.user?.permissions ?? req.permissions ?? req.admin?.permissions ?? [],
  );
  if (!hasPermission(permissions, requiredPermission)) {
    return res.status(403).json({ error: 'Access denied.' });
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
