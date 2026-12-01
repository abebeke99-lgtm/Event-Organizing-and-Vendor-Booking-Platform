export const CUSTOMER_DASHBOARD_NAVIGATION = Object.freeze([
  Object.freeze({ id: 'overview', labelKey: 'nav.dashboard.overview' }),
  Object.freeze({ id: 'browse-events', labelKey: 'nav.events.browse' }),
  Object.freeze({ id: 'bookings', labelKey: 'nav.dashboard.myBookings' }),
  Object.freeze({ id: 'payments', labelKey: 'nav.customer.payments' }),
  Object.freeze({ id: 'messages', labelKey: 'nav.dashboard.messages' }),
  Object.freeze({ id: 'notifications', labelKey: 'nav.dashboard.notifications' }),
  Object.freeze({ id: 'profile', labelKey: 'nav.customer.myProfile' }),
  Object.freeze({ id: 'account-settings', labelKey: 'nav.dashboard.accountSettings' }),
]);

const CUSTOMER_DASHBOARD_VIEWS = new Set([
  ...CUSTOMER_DASHBOARD_NAVIGATION.map(({ id }) => id),
  'updates',
  'vendors',
  'services',
  'categories',
  'history',
  'events',
  'guests',
  'favorites',
  'quotations',
  'reviews',
  'support',
]);

export function getCustomerDashboardView(search) {
  const requestedView = new URLSearchParams(search).get('view');
  return CUSTOMER_DASHBOARD_VIEWS.has(requestedView) ? requestedView : 'overview';
}

export function customerDashboardViewPath(view) {
  if (!CUSTOMER_DASHBOARD_VIEWS.has(view)) return null;
  return `/customer/dashboard?view=${encodeURIComponent(view)}`;
}
