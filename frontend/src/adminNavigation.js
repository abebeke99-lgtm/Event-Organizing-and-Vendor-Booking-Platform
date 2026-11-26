export const ADMIN_DASHBOARD_SLUGS = Object.freeze([
  'overview',
  'homepage-content',
  'posts',
  'users',
  'vendors',
  'vendor-verification',
  'roles',
  'categories',
  'events',
  'bookings',
  'package-requests',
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
]);

const requiredPermissions = Object.freeze({
  overview: 'dashboard.view',
  posts: 'posts.view',
  users: 'users.view',
  vendors: 'vendors.view',
  'vendor-verification': 'vendors.approve',
  categories: 'events.view',
  roles: 'roles.view',
  events: 'events.view',
  bookings: 'bookings.view',
  payments: 'payments.view',
  refunds: 'payments.view',
  reviews: 'posts.view',
  complaints: 'contact.view',
  messages: 'contact.view',
  'package-requests': 'events.view',
  reports: 'reports.view',
  notifications: 'notifications.view',
  settings: 'settings.view',
  'audit-logs': 'audit_logs.view',
  profile: 'profile.view',
  'hero-images': 'posts.view',
  'homepage-content': 'posts.view',
  'account-settings': 'profile.edit',
});

export function adminPermissionForSlug(slug) {
  return requiredPermissions[slug] || 'dashboard.view';
}

export function hasAdminPermission(user, permission) {
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  return permissions.includes('*')
    || permissions.includes('admin:*')
    || permissions.includes(permission);
}

export function filterAdminMenuItems(items, user) {
  return items.filter(([slug]) => slug === 'logout'
    || hasAdminPermission(user, adminPermissionForSlug(slug)));
}

export function adminPathForSlug(slug) {
  const section = ADMIN_DASHBOARD_SLUGS.includes(slug) ? slug : 'overview';
  if (section === 'messages') return '/admin/contact-messages';
  return section === 'overview' ? '/admin' : `/admin/${section}`;
}

export function adminSlugFromPath(path) {
  const pathname = String(path ?? '').split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  if (pathname === '/admin/dashboard') return 'overview';
  if (pathname === '/admin/contact-messages') return 'messages';
  const match = pathname.match(/^\/admin(?:\/([^/]+))?$/);
  if (!match) return null;
  const section = match[1] === 'contact-messages' ? 'messages' : match[1] || 'overview';
  return ADMIN_DASHBOARD_SLUGS.includes(section) ? section : 'overview';
}