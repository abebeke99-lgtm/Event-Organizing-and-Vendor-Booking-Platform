export const PROVIDER_NAVIGATION_KEYS = Object.freeze([
  'provider-overview',
  'provider-my-events',
  'provider-create-event',
  'provider-event-calendar',
  'provider-find-services',
  'provider-saved-services',
  'provider-guest-management',
  'provider-business-profile',
  'provider-vendor-verification',
  'provider-my-services',
  'provider-my-products',
  'provider-posts',
  'provider-pricing-packages',
  'provider-availability-calendar',
  'provider-booking-requests',
  'provider-confirmed-bookings',
  'provider-booking-history',
  'provider-product-requests',
  'provider-product-orders',
  'provider-event-bookings',
  'provider-manage-quotations',
  'provider-event-quotations',
  'provider-payments-earnings',
  'provider-product-payments',
  'provider-budget-expenses',
  'provider-customer-management',
  'provider-messages',
  'provider-event-messages',
  'provider-notifications',
  'provider-event-notifications',
  'provider-reviews-ratings',
  'provider-support',
  'provider-business-reports',
  'provider-event-reports',
  'provider-profile-settings',
  'provider-account-settings',
]);

export const providerNavigation = Object.freeze([
  {
    id: 'provider-dashboard',
    labelKey: 'nav.provider.dashboard',
    items: [
      { key: 'provider-overview', labelKey: 'nav.provider.overview', route: '/provider/dashboard?workspace=events&view=overview', icon: 'LayoutDashboard', permission: 'dashboard.view', workspace: 'events', view: 'overview' },
    ],
  },
  {
    id: 'provider-event-management',
    labelKey: 'nav.provider.eventManagement',
    items: [
      { key: 'provider-my-events', labelKey: 'nav.provider.myEvents', route: '/provider/dashboard?workspace=events&view=events', icon: 'CalendarDays', permission: 'events.view_own', workspace: 'events', view: 'events', capability: 'events' },
      { key: 'provider-create-event', labelKey: 'nav.provider.createEvent', route: '/provider/dashboard?workspace=events&view=create-event', icon: 'CalendarDays', permission: 'events.manage_own', workspace: 'events', view: 'create-event', capability: 'events' },
      { key: 'provider-event-calendar', labelKey: 'nav.provider.eventCalendar', route: '/provider/dashboard?workspace=events&view=calendar', icon: 'CalendarRange', permission: 'events.view_own', workspace: 'events', view: 'calendar', capability: 'events' },
      { key: 'provider-find-services', labelKey: 'nav.provider.findServices', route: '/provider/dashboard?workspace=events&view=services', icon: 'Search', permission: 'services.view', workspace: 'events', view: 'services', capability: 'events' },
      { key: 'provider-saved-services', labelKey: 'nav.provider.savedServices', route: '/provider/dashboard?workspace=events&view=saved-services', icon: 'Bookmark', permission: 'favorites.manage_own', workspace: 'events', view: 'saved-services', capability: 'events' },
      { key: 'provider-guest-management', labelKey: 'nav.provider.guestManagement', route: '/provider/dashboard?workspace=events&view=guests', icon: 'Users', permission: 'events.manage_own', workspace: 'events', view: 'guests', capability: 'events' },
    ],
  },
  {
    id: 'provider-my-business',
    labelKey: 'nav.provider.myBusiness',
    items: [
      { key: 'provider-business-profile', labelKey: 'nav.provider.businessProfile', route: '/provider/dashboard?workspace=services&view=profile', icon: 'Building2', permission: 'vendors.manage_own', workspace: 'services', view: 'profile', capability: 'services' },
      { key: 'provider-vendor-verification', labelKey: 'nav.provider.vendorVerification', route: '/provider/dashboard?workspace=services&view=verification', icon: 'BadgeCheck', permission: 'vendors.view_own', workspace: 'services', view: 'verification', capability: 'services' },
      { key: 'provider-my-services', labelKey: 'nav.provider.myServices', route: '/provider/dashboard?workspace=services&view=services', icon: 'BriefcaseBusiness', permission: 'services.manage_own', workspace: 'services', view: 'services', capability: 'services' },
      { key: 'provider-my-products', labelKey: 'nav.provider.myProducts', route: '/provider/dashboard?workspace=services&view=products', icon: 'Package', permission: 'services.manage_own', workspace: 'services', view: 'products', capability: 'services' },
      { key: 'provider-posts', labelKey: 'nav.admin.groupContentManagement', route: '/provider/new-post', icon: 'FileText', permission: 'posts.manage_own', workspace: 'services', view: 'posts' },
      { key: 'provider-pricing-packages', labelKey: 'nav.provider.pricingPackages', route: '/provider/dashboard?workspace=services&view=pricing', icon: 'Tags', permission: 'services.manage_own', workspace: 'services', view: 'pricing', capability: 'services' },
      { key: 'provider-availability-calendar', labelKey: 'nav.provider.availabilityCalendar', route: '/provider/dashboard?workspace=services&view=availability', icon: 'CalendarCheck', permission: 'services.manage_own', workspace: 'services', view: 'availability', capability: 'services' },
    ],
  },
  {
    id: 'provider-bookings',
    labelKey: 'nav.provider.bookings',
    items: [
      { key: 'provider-booking-requests', labelKey: 'nav.provider.bookingRequests', route: '/provider/dashboard?workspace=services&view=requests', icon: 'Inbox', permission: 'bookings.view_own', workspace: 'services', view: 'requests', capability: 'services' },
      { key: 'provider-confirmed-bookings', labelKey: 'nav.provider.confirmedBookings', route: '/provider/dashboard?workspace=services&view=confirmed', icon: 'CircleCheck', permission: 'bookings.view_own', workspace: 'services', view: 'confirmed', capability: 'services' },
      { key: 'provider-booking-history', labelKey: 'nav.provider.bookingHistory', route: '/provider/dashboard?workspace=services&view=history', icon: 'History', permission: 'bookings.view_own', workspace: 'services', view: 'history', capability: 'services' },
      { key: 'provider-product-requests', labelKey: 'nav.provider.productRequests', route: '/provider/dashboard?workspace=services&view=product-requests', icon: 'Inbox', permission: 'bookings.view_own', workspace: 'services', view: 'product-requests', capability: 'services' },
      { key: 'provider-product-orders', labelKey: 'nav.provider.productOrders', route: '/provider/dashboard?workspace=services&view=product-orders', icon: 'ClipboardList', permission: 'bookings.view_own', workspace: 'services', view: 'product-orders', capability: 'services' },
      { key: 'provider-event-bookings', labelKey: 'nav.provider.bookingManagement', route: '/provider/dashboard?workspace=events&view=bookings', icon: 'ClipboardList', permission: 'bookings.view_own', workspace: 'events', view: 'bookings', capability: 'events' },
    ],
  },
  {
    id: 'provider-quotations',
    labelKey: 'nav.provider.quotations',
    items: [
      { key: 'provider-manage-quotations', labelKey: 'nav.provider.serviceQuotations', route: '/provider/dashboard?workspace=services&view=quotations', icon: 'FileText', permission: 'quotes.manage_own', workspace: 'services', view: 'quotations', capability: 'services' },
      { key: 'provider-event-quotations', labelKey: 'nav.provider.eventQuotations', route: '/provider/dashboard?workspace=events&view=quotations', icon: 'FileText', permission: 'quotes.manage_own', workspace: 'events', view: 'quotations', capability: 'events' },
    ],
  },
  {
    id: 'provider-finance',
    labelKey: 'nav.provider.finance',
    items: [
      { key: 'provider-payments-earnings', labelKey: 'nav.provider.financialManagement', route: '/provider/dashboard?workspace=services&view=payments', icon: 'WalletCards', permission: 'payments.view_own', workspace: 'services', view: 'payments', capability: 'services' },
      { key: 'provider-product-payments', labelKey: 'nav.provider.productPayments', route: '/provider/dashboard?workspace=services&view=product-payments', icon: 'CreditCard', permission: 'payments.view_own', workspace: 'services', view: 'product-payments', capability: 'services' },
      { key: 'provider-budget-expenses', labelKey: 'nav.provider.budgetExpenses', route: '/provider/dashboard?workspace=events&view=budget', icon: 'Calculator', permission: 'dashboard.reports', workspace: 'events', view: 'budget', capability: 'events' },
    ],
  },
  {
    id: 'provider-communication',
    labelKey: 'nav.provider.communication',
    items: [
      { key: 'provider-customer-management', labelKey: 'nav.provider.customerManagement', route: '/provider/dashboard?workspace=services&view=customers', icon: 'Users', permission: 'bookings.view_own', workspace: 'services', view: 'customers', capability: 'services' },
      { key: 'provider-messages', labelKey: 'nav.provider.messages', route: '/provider/dashboard?workspace=services&view=messages', icon: 'MessagesSquare', permission: 'messages.view', workspace: 'services', view: 'messages', capability: 'services' },
      { key: 'provider-event-messages', labelKey: 'nav.provider.messages', route: '/provider/dashboard?workspace=events&view=messages', icon: 'MessagesSquare', permission: 'messages.view', workspace: 'events', view: 'messages', capability: 'events' },
      { key: 'provider-notifications', labelKey: 'nav.provider.notifications', route: '/provider/dashboard?workspace=services&view=notifications', icon: 'Bell', permission: 'notifications.view_own', workspace: 'services', view: 'notifications', capability: 'services' },
      { key: 'provider-event-notifications', labelKey: 'nav.provider.notifications', route: '/provider/dashboard?workspace=events&view=notifications', icon: 'Bell', permission: 'notifications.view_own', workspace: 'events', view: 'notifications', capability: 'events' },
      { key: 'provider-reviews-ratings', labelKey: 'nav.provider.reviewsRatings', route: '/provider/dashboard?workspace=services&view=reviews', icon: 'Star', permission: 'reviews.view_own', workspace: 'services', view: 'reviews', capability: 'services' },
      { key: 'provider-support', labelKey: 'nav.provider.support', route: '/provider/dashboard?workspace=services&view=support', icon: 'LifeBuoy', permission: 'support.tickets.view_own', workspace: 'services', view: 'support' },
    ],
  },
  {
    id: 'provider-reports',
    labelKey: 'nav.provider.reports',
    items: [
      { key: 'provider-business-reports', labelKey: 'nav.provider.businessReports', route: '/provider/dashboard?workspace=services&view=reports', icon: 'ChartNoAxesCombined', permission: 'dashboard.reports', workspace: 'services', view: 'reports', capability: 'services' },
      { key: 'provider-event-reports', labelKey: 'nav.provider.businessReports', route: '/provider/dashboard?workspace=events&view=reports', icon: 'ChartNoAxesCombined', permission: 'dashboard.reports', workspace: 'events', view: 'reports', capability: 'events' },
    ],
  },
  {
    id: 'provider-settings',
    labelKey: 'nav.provider.settings',
    items: [
      { key: 'provider-profile-settings', labelKey: 'nav.provider.profileSettings', route: '/provider/dashboard?workspace=events&view=profile', icon: 'UserRoundCog', permission: 'profile.view', workspace: 'events', view: 'profile', capability: 'events' },
      { key: 'provider-account-settings', labelKey: 'nav.provider.accountSettings', route: '/provider/dashboard?workspace=services&view=account', icon: 'Settings', permission: 'profile.edit', workspace: 'services', view: 'account', capability: 'services' },
    ],
  },
]);

export function providerNavigationFlat() {
  return providerNavigation.flatMap((group) => group.items);
}

export const PROVIDER_DASHBOARD_SECTIONS = Object.freeze([
  {
    id: 'provider-section-dashboard',
    labelKey: 'nav.provider.dashboard',
    icon: 'LayoutDashboard',
    defaultItemKey: 'provider-overview',
    itemKeys: ['provider-overview'],
    views: ['events:overview', 'services:overview'],
  },
  {
    id: 'provider-section-event-operations',
    labelKey: 'nav.provider.eventOperationsManagement',
    icon: 'CalendarRange',
    defaultItemKey: 'provider-my-events',
    itemKeys: [
      'provider-my-events', 'provider-create-event', 'provider-event-calendar', 'provider-find-services', 'provider-saved-services',
      'provider-guest-management', 'provider-my-services', 'provider-my-products',
      'provider-pricing-packages', 'provider-availability-calendar', 'provider-event-bookings',
      'provider-booking-requests', 'provider-confirmed-bookings', 'provider-booking-history',
      'provider-product-requests', 'provider-product-orders', 'provider-manage-quotations',
      'provider-event-quotations', 'provider-event-messages', 'provider-event-notifications',
    ],
    views: [
      'events:events', 'events:create-event', 'events:calendar', 'events:services', 'events:saved-services', 'events:guests',
      'events:vendors', 'events:favorites', 'events:coordination', 'events:bookings',
      'events:quotations',
      'events:messages', 'events:notifications',
      'services:services', 'services:products', 'services:add-edit-services', 'services:categories',
      'services:pricing', 'services:availability', 'services:requests',
      'services:confirmed', 'services:history', 'services:product-requests', 'services:product-orders',
      'services:quotations',
    ],
  },
  {
    id: 'provider-section-customers',
    labelKey: 'nav.provider.customerManagement',
    icon: 'Users',
    defaultItemKey: 'provider-customer-management',
    itemKeys: ['provider-customer-management', 'provider-messages', 'provider-notifications', 'provider-reviews-ratings'],
    views: ['services:customers', 'services:messages', 'services:notifications', 'services:reviews'],
  },
  {
    id: 'provider-section-finance-business',
    labelKey: 'nav.provider.financeBusinessManagement',
    icon: 'BriefcaseBusiness',
    defaultItemKey: 'provider-payments-earnings',
    itemKeys: [
      'provider-payments-earnings',
      'provider-product-payments',
      'provider-budget-expenses',
      'provider-business-profile',
      'provider-vendor-verification',
    ],
    views: [
      'services:payments',
      'services:product-payments',
      'events:budget',
      'services:profile',
      'services:verification',
    ],
  },
  {
    id: 'provider-section-new-post',
    labelKey: 'nav.admin.groupContentManagement',
    icon: 'FileText',
    defaultItemKey: 'provider-posts',
    itemKeys: ['provider-posts'],
    views: ['services:posts', 'events:posts'],
  },
  {
    id: 'provider-section-reports',
    labelKey: 'nav.provider.reports',
    icon: 'ChartNoAxesCombined',
    defaultItemKey: 'provider-event-reports',
    itemKeys: ['provider-event-reports', 'provider-business-reports'],
    views: ['events:reports', 'services:reports'],
  },
  {
    id: 'provider-section-support',
    labelKey: 'nav.provider.support',
    icon: 'LifeBuoy',
    defaultItemKey: 'provider-support',
    itemKeys: ['provider-support'],
    views: ['events:support', 'services:support'],
  },
  {
    id: 'provider-section-account',
    labelKey: 'nav.provider.settings',
    icon: 'Settings',
    defaultItemKey: 'provider-account-settings',
    itemKeys: ['provider-profile-settings', 'provider-account-settings'],
    views: ['events:profile', 'events:settings', 'services:account', 'services:settings'],
  },
]);

export function getAuthorizedProviderNavigationItems(user) {
  const normalizePermission = (value) => String(value ?? '').trim().replace(/:/g, '.').replace(/\.+/g, '.');
  const permissions = (Array.isArray(user?.permissions) ? user.permissions : [])
    .map(normalizePermission)
    .filter(Boolean);
  const hasPermission = (permission) => permissions.includes('*')
    || permissions.includes('admin.*')
    || permissions.includes(normalizePermission(permission));
  const hasEventCapability = Boolean(user?.providerCapabilities?.events);
  const hasServiceCapability = Boolean(user?.providerCapabilities?.services);

  return providerNavigationFlat().filter((item) => (!item.capability
    || (item.capability === 'events' ? hasEventCapability : hasServiceCapability))
    && hasPermission(item.permission));
}

export function getProviderDashboardSectionId(workspace, view) {
  const route = `${workspace}:${view}`;
  return PROVIDER_DASHBOARD_SECTIONS.find((section) => section.views.includes(route))?.id
    || 'provider-section-dashboard';
}

const PROVIDER_SECTION_DEFAULT_DESTINATIONS = Object.freeze({
  'provider-section-dashboard': { workspace: 'events', view: 'overview' },
  'provider-section-event-operations': { workspace: 'events', view: 'events' },
  'provider-section-customers': { workspace: 'services', view: 'customers' },
  'provider-section-finance-business': { workspace: 'services', view: 'payments' },
  'provider-section-new-post': { workspace: 'services', view: 'posts' },
  'provider-section-reports': { workspace: 'events', view: 'reports' },
  'provider-section-support': { workspace: 'services', view: 'support' },
  'provider-section-account': { workspace: 'services', view: 'account' },
});

export function getProviderSectionDefaultDestination(sectionId, authorizedItems, capabilities = {}) {
  const destination = PROVIDER_SECTION_DEFAULT_DESTINATIONS[sectionId];
  if (!destination) return null;
  const items = Array.isArray(authorizedItems) ? authorizedItems : [];
  const section = PROVIDER_DASHBOARD_SECTIONS.find((entry) => entry.id === sectionId);
  if (!section) return null;
  if (sectionId === 'provider-section-dashboard') {
    if (!items.some((item) => item.key === 'provider-overview')) return null;
    const workspace = capabilities.hasEventCapability === false && capabilities.hasServiceCapability
      ? 'services'
      : destination.workspace;
    const capabilityKey = workspace === 'events' ? 'hasEventCapability' : 'hasServiceCapability';
    return capabilities[capabilityKey] === false ? null : { workspace, view: destination.view };
  }
  const preferredItem = items.find((item) => item.key === section.defaultItemKey);
  const availableSectionItem = preferredItem
    || items.find((item) => section.itemKeys.includes(item.key));
  if (availableSectionItem) {
    const capabilityKey = availableSectionItem.workspace === 'events'
      ? 'hasEventCapability'
      : 'hasServiceCapability';
    if (capabilities[capabilityKey] === false) return null;
    return { workspace: availableSectionItem.workspace, view: availableSectionItem.view };
  }
  return null;
}

export function resolveProviderDashboardSelection(search, capabilities = {}) {
  const rawSearch = String(search || '');
  if (rawSearch.split(/[?#]/, 1)[0] === '/provider/new-post') {
    return {
      workspace: capabilities.hasServiceCapability ? 'services' : 'events',
      view: 'posts',
    };
  }
  const params = new URLSearchParams(rawSearch);
  const requestedWorkspace = params.get('workspace');
  const requestedView = params.get('view');
  const hasEventCapability = Boolean(capabilities.hasEventCapability);
  const hasServiceCapability = Boolean(capabilities.hasServiceCapability);
  const defaultWorkspace = hasEventCapability ? 'events' : hasServiceCapability ? 'services' : 'events';
  const defaultView = 'overview';

  if (!requestedWorkspace) {
    return { workspace: defaultWorkspace, view: requestedView || defaultView };
  }
  if (requestedWorkspace !== 'events' && requestedWorkspace !== 'services') {
    return { workspace: defaultWorkspace, view: defaultView };
  }
  const allowed = requestedWorkspace === 'events' ? hasEventCapability : hasServiceCapability;
  if (!allowed) return { workspace: defaultWorkspace, view: defaultView };
  if (!requestedView) return { workspace: requestedWorkspace, view: defaultView };
  const route = `${requestedWorkspace}:${requestedView}`;
  const viewIsKnown = PROVIDER_DASHBOARD_SECTIONS.some((section) => section.views.includes(route));
  if (!viewIsKnown) return { workspace: defaultWorkspace, view: defaultView };
  return { workspace: requestedWorkspace, view: requestedView };
}
