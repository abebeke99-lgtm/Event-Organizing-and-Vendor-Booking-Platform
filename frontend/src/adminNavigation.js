export const ADMIN_DASHBOARD_SLUGS = [
  'overview',
  'event-operations',
  'users',
  'customers',
  'providers',
  'roles',
  'access-control',
  'services',
  'all-providers',
  'homepage-content',
  'posts',
  'vendors',
  'vendor-verification',
  'categories',
  'events',
  'package-requests',
  'bookings',
  'loyalty',
  'payments',
  'refunds',
  'reviews',
  'complaints',
  'messages',
  'reports',
  'notifications',
  'audit-logs',
  'settings',
  'profile',
  'hero-images',
  'account-settings',
  'verification-requests',
  'approved-providers',
  'rejected-providers',
  'pending-events',
  'approved-events',
  'rejected-events',
  'booking-status',
  'booking-disputes',
  'transactions',
  'user-reports',
  'event-reports',
  'booking-reports',
  'financial-reports',
  'provider-performance',
];

export const ADMIN_UNAVAILABLE_SLUGS = [
  'pending-services',
  'approved-services',
  'rejected-services',
  'event-categories',
  'commission-management',
  'provider-payouts',
  'about-us-content',
  'security-settings',
];

const adminPermissions = {
  overview: 'dashboard.view',
  'event-operations': 'event-operations.view',
  users: 'users.view',
  customers: 'users.view',
  providers: 'users.view',
  roles: 'roles.view',
  'access-control': 'roles.view',
  services: 'services.view',
  'all-providers': 'vendors.view',
  vendors: 'vendors.view',
  'vendor-verification': 'vendors.approve',
  'verification-requests': 'vendors.approve',
  'approved-providers': 'vendors.view',
  'rejected-providers': 'vendors.view',
  events: 'events.view',
  'pending-events': 'events.view',
  'approved-events': 'events.view',
  'rejected-events': 'events.view',
  categories: 'categories.view',
  'event-categories': 'categories.view',
  'pending-services': 'categories.view',
  'approved-services': 'categories.view',
  'rejected-services': 'categories.view',
  bookings: 'bookings.view',
  loyalty: 'loyalty.view',
  'booking-status': 'bookings.view',
  'booking-disputes': 'bookings.view',
  payments: 'payments.view',
  transactions: 'payments.view',
  refunds: 'payments.view',
  'commission-management': 'payments.view',
  'provider-payouts': 'payments.view',
  posts: 'posts.view',
  'homepage-content': 'posts.view',
  'hero-images': 'posts.view',
  'about-us-content': 'posts.view',
  notifications: 'notifications.view',
  messages: 'contact.view',
  complaints: 'contact.view',
  reviews: 'reviews.view',
  reports: 'reports.view',
  'user-reports': 'reports.view',
  'event-reports': 'reports.view',
  'booking-reports': 'reports.view',
  'financial-reports': 'reports.view',
  'provider-performance': 'reports.view',
  'audit-logs': 'audit.view',
  settings: 'system.settings.manage',
  'security-settings': 'system.settings.manage',
  profile: 'profile.view',
  'account-settings': 'profile.edit',
  'package-requests': 'events.view',
};

const adminPathOverrides = {
  overview: '/admin/dashboard',
  'event-operations': '/admin/event-operations',
  vendors: '/admin/vendors',
  'vendor-verification': '/admin/vendor-verification',
  'verification-requests': '/admin/verification-requests',
  'approved-providers': '/admin/approved-providers',
  'rejected-providers': '/admin/rejected-providers',
  categories: '/admin/categories',
  services: '/admin/services',
  events: '/admin/events',
  'pending-events': '/admin/pending-events',
  'approved-events': '/admin/approved-events',
  'rejected-events': '/admin/rejected-events',
  bookings: '/admin/bookings',
  'booking-status': '/admin/booking-status',
  'booking-disputes': '/admin/booking-disputes',
  payments: '/admin/payments',
  transactions: '/admin/transactions',
  refunds: '/admin/refunds',
  messages: '/admin/contact-messages',
};

const legacyRoleManagementTabs = {
  '/admin/role-permissions': 'permissions',
  '/admin/permission-groups': 'groups',
  '/admin/assign-roles': 'assign',
  '/admin/roles/permissions': 'permissions',
  '/admin/roles/role-permissions': 'permissions',
  '/admin/roles/groups': 'groups',
  '/admin/roles/permission-groups': 'groups',
  '/admin/roles/assign': 'assign',
  '/admin/roles/assign-roles': 'assign',
};

export function legacyRoleManagementTabForPath(pathname) {
  const path = String(pathname || '').split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  return legacyRoleManagementTabs[path] || null;
}

export function adminPermissionForSlug(slug) {
  return adminPermissions[slug] || 'dashboard.view';
}

export function hasAdminPermission(user, permission) {
  const normalize = (value) => String(value ?? '').trim().replace(/:/g, '.').replace(/\.+/g, '.');
  const permissions = (Array.isArray(user?.permissions) ? user.permissions : [])
    .map(normalize)
    .filter(Boolean);
  const required = normalize(permission);
  if (permissions.includes('*') || permissions.includes('admin.*')) return true;
  if (permissions.includes(required)) return true;
  const aliases = {
    'event-operations.view': ['events.view', 'services.view', 'bookings.view'],
    'vendors.approve': ['vendors.verify'],
    'posts.view': ['content.view'],
    'reviews.view': ['posts.view', 'reviews.moderate'],
    'categories.view': ['events.view'],
    'contact.view': ['messages.view'],
    'notifications.view': ['notifications.manage'],
    'audit_logs.view': ['audit.view'],
    'audit.view': ['audit_logs.view'],
  };
  if ((aliases[required] || []).some((alias) => permissions.includes(alias))) return true;
  const module = required.split('.')[0];
  return permissions.includes(`${module}.*`);
}

export function filterAdminMenuItems(items, user) {
  const permissions = new Set(user?.permissions || []);
  return items.filter(([slug]) => slug === 'logout'
    || hasAdminPermission({ ...user, permissions: [...permissions] }, adminPermissionForSlug(slug)));
}

export function firstAuthorizedAdminSlug(user, slugs) {
  return slugs.find((slug) => !ADMIN_UNAVAILABLE_SLUGS.includes(slug)
    && hasAdminPermission(user, adminPermissionForSlug(slug))) || null;
}

export function adminPathForSlug(slug) {
  if (ADMIN_UNAVAILABLE_SLUGS.includes(slug)) return null;
  if (slug === 'logout') return '/admin/logout';
  if (slug === 'profile') return '/admin/profile';
  if (slug === 'account-settings') return '/admin/account-settings';
  if (slug === 'role-permissions') return '/admin/roles?tab=permissions';
  if (slug === 'permission-groups') return '/admin/roles?tab=groups';
  if (slug === 'assign-roles') return '/admin/roles?tab=assign';
  if (slug === 'access-control') return '/admin/access-control';
  if (slug === 'categories') return '/admin/services?tab=categories';
  if (slug === 'settings') return '/admin/settings';
  if (slug === 'homepage-content') return '/admin/homepage-content';
  if (slug === 'hero-images') return '/admin/hero-images';
  if (slug === 'posts') return '/admin/posts';
  if (slug === 'notifications') return '/admin/notifications';
  if (slug === 'audit-logs') return '/admin/audit-logs';
  if (slug === 'complaints') return '/admin/complaints';
  if (slug === 'reviews') return '/admin/reviews';
  if (slug === 'package-requests') return '/admin/package-requests';
  if (slug === 'reports') return '/admin/reports';
  return adminPathOverrides[slug] || `/admin/${ADMIN_DASHBOARD_SLUGS.includes(slug) ? slug : 'overview'}`;
}

export function adminSlugFromPath(pathname) {
  const pathnameOnly = String(pathname || '').split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  if (legacyRoleManagementTabForPath(pathnameOnly)) return 'roles';
  if (pathnameOnly === '/admin/categories') return 'services';
  if (pathnameOnly === '/' || pathnameOnly === '/admin' || pathnameOnly === '/admin/dashboard') return 'overview';
  if (pathnameOnly === '/admin/homepage') return 'homepage-content';
  if (pathnameOnly === '/admin/contact-messages') return 'messages';
  if (pathnameOnly === '/admin/complaints-and-support') return 'complaints';
  const match = pathnameOnly.match(/^\/admin(?:\/([^/]+))?$/);
  if (!match) return null;
  const slug = match[1] || 'overview';
  return ADMIN_DASHBOARD_SLUGS.includes(slug) ? slug : 'overview';
}
