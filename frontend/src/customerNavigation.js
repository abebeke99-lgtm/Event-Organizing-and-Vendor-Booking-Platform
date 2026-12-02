export const CUSTOMER_DASHBOARD_NAVIGATION = Object.freeze([
  Object.freeze({ id: 'overview', labelKey: 'nav.dashboard.overview' }),
  Object.freeze({ id: 'updates', labelKey: 'nav.customer.posts' }),
  Object.freeze({ id: 'vendors', labelKey: 'nav.customer.browseVendors' }),
  Object.freeze({ id: 'services', labelKey: 'nav.customer.searchServices' }),
  Object.freeze({ id: 'categories', labelKey: 'nav.customer.serviceCategories' }),
  Object.freeze({ id: 'events', labelKey: 'nav.customer.myEvents' }),
  Object.freeze({ id: 'guests', labelKey: 'nav.customer.guestList' }),
  Object.freeze({ id: 'bookings', labelKey: 'nav.dashboard.myBookings' }),
  Object.freeze({ id: 'tickets', labelKey: 'nav.customer.myTickets' }),
  Object.freeze({ id: 'history', labelKey: 'nav.customer.bookingHistory' }),
  Object.freeze({ id: 'favorites', labelKey: 'nav.customer.wishlist' }),
  Object.freeze({ id: 'quotations', labelKey: 'nav.customer.requestQuotations' }),
  Object.freeze({ id: 'payments', labelKey: 'nav.customer.payments' }),
  Object.freeze({ id: 'reviews', labelKey: 'nav.customer.reviews' }),
  Object.freeze({ id: 'support', labelKey: 'nav.customer.support' }),
  Object.freeze({ id: 'profile', labelKey: 'nav.customer.myProfile' }),
]);

const CUSTOMER_DASHBOARD_VIEWS = new Set([
  ...CUSTOMER_DASHBOARD_NAVIGATION.map(({ id }) => id),
  'browse-events',
  'messages',
  'notifications',
  'account-settings',
]);

export function getCustomerDashboardView(search) {
  const requestedView = new URLSearchParams(search).get('view');
  return CUSTOMER_DASHBOARD_VIEWS.has(requestedView) ? requestedView : 'overview';
}

export function customerDashboardViewPath(view) {
  if (!CUSTOMER_DASHBOARD_VIEWS.has(view)) return null;
  return `/customer/dashboard?view=${encodeURIComponent(view)}`;
}
