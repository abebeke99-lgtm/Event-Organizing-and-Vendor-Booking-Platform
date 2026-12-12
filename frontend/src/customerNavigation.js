const navigationItem = (id, labelKey) => Object.freeze({ id, labelKey });

export const CUSTOMER_DASHBOARD_NAVIGATION = Object.freeze([
  Object.freeze({
    id: 'dashboard',
    mainItemId: 'overview',
    labelKey: 'nav.customer.groupDashboard',
    items: Object.freeze([navigationItem('overview', 'nav.dashboard.overview')]),
  }),
  Object.freeze({
    id: 'discover',
    mainItemId: 'discover',
    labelKey: 'nav.customer.groupDiscover',
    items: Object.freeze([
      navigationItem('discover', 'nav.customer.groupDiscover'),
      navigationItem('vendors', 'nav.customer.browseVendors'),
      navigationItem('services', 'nav.customer.searchServices'),
      navigationItem('categories', 'nav.customer.serviceCategories'),
      navigationItem('updates', 'nav.customer.posts'),
    ]),
  }),
  Object.freeze({
    id: 'my-events',
    mainItemId: 'events',
    labelKey: 'nav.customer.groupEvents',
    items: Object.freeze([
      navigationItem('events', 'nav.customer.myEvents'),
      navigationItem('guests', 'nav.customer.guestList'),
      navigationItem('tickets', 'nav.customer.myTickets'),
    ]),
  }),
  Object.freeze({
    id: 'bookings',
    mainItemId: 'bookings',
    labelKey: 'nav.customer.groupBookings',
    items: Object.freeze([
      navigationItem('bookings', 'nav.dashboard.myBookings'),
      navigationItem('history', 'nav.customer.bookingHistory'),
      navigationItem('quotations', 'nav.customer.requestQuotations'),
    ]),
  }),
  Object.freeze({
    id: 'payments',
    mainItemId: 'payments',
    labelKey: 'nav.customer.groupPayments',
    items: Object.freeze([
      navigationItem('payments', 'nav.customer.payments'),
      navigationItem('invoices', 'nav.customer.invoices'),
      navigationItem('refunds', 'nav.customer.refunds'),
    ]),
  }),
  Object.freeze({
    id: 'products',
    mainItemId: 'products',
    labelKey: 'nav.customer.groupProducts',
    items: Object.freeze([navigationItem('products', 'nav.customer.groupProducts')]),
  }),
  Object.freeze({
    id: 'engagement',
    mainItemId: 'favorites',
    labelKey: 'nav.customer.groupEngagement',
    items: Object.freeze([
      navigationItem('favorites', 'nav.customer.wishlist'),
      navigationItem('reviews', 'nav.customer.reviews'),
      navigationItem('messages', 'nav.customer.messages'),
      navigationItem('notifications', 'nav.dashboard.notifications'),
    ]),
  }),
  Object.freeze({
    id: 'support',
    mainItemId: 'support',
    labelKey: 'nav.customer.groupSupport',
    items: Object.freeze([
      navigationItem('support', 'nav.customer.support'),
      navigationItem('complaints', 'nav.customer.complaints'),
    ]),
  }),
  Object.freeze({
    id: 'content-management',
    mainItemId: 'updates',
    labelKey: 'nav.admin.groupContentManagement',
    items: Object.freeze([
      navigationItem('updates', 'nav.admin.groupContentManagement'),
    ]),
  }),
  Object.freeze({
    id: 'settings',
    mainItemId: 'profile',
    labelKey: 'nav.customer.settings',
    items: Object.freeze([
      navigationItem('profile', 'nav.customer.myProfile'),
      navigationItem('account-settings', 'nav.customer.settings'),
    ]),
  }),
]);

export function getCustomerDashboardMainMenuItem(view) {
  if (['product-marketplace', 'product-requests', 'product-orders', 'product-payments'].includes(view)) {
    return 'products';
  }
  if (view === 'updates') return 'updates';
  return CUSTOMER_DASHBOARD_NAVIGATION.find(({ items }) => items.some(({ id }) => id === view))
    ?.mainItemId || 'overview';
}

const CUSTOMER_DASHBOARD_VIEWS = new Set([
  ...CUSTOMER_DASHBOARD_NAVIGATION.flatMap(({ items }) => items.map(({ id }) => id).filter((id) => id !== 'logout')),
  'product-marketplace',
  'product-requests',
  'product-orders',
  'product-payments',
  'browse-events',
]);

export function getCustomerDashboardView(search) {
  const requestedView = new URLSearchParams(search).get('view');
  return CUSTOMER_DASHBOARD_VIEWS.has(requestedView) ? requestedView : 'overview';
}

export function customerDashboardViewPath(view) {
  if (!CUSTOMER_DASHBOARD_VIEWS.has(view)) return null;
  return `/customer/dashboard?view=${encodeURIComponent(view)}`;
}

export function customerDiscoverSearchPath(query, search = '') {
  const params = new URLSearchParams(search);
  params.set('view', 'discover');
  if (query) params.set('q', query);
  else params.delete('q');
  return `/customer/dashboard?${params.toString()}`;
}

export function getCustomerDashboardWorkspaceView(view) {
  if (view === 'invoices' || view === 'refunds') return 'payments';
  if (view === 'complaints') return 'support';
  if (view === 'groups') return 'guests';
  return view;
}
