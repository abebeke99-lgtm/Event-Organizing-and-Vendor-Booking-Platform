export const PROVIDER_NAVIGATION_KEYS = Object.freeze([
  'provider-overview',
  'provider-my-events',
  'provider-event-calendar',
  'provider-find-services',
  'provider-saved-services',
  'provider-guest-management',
  'provider-business-profile',
  'provider-vendor-verification',
  'provider-my-services',
  'provider-posts',
  'provider-pricing-packages',
  'provider-availability-calendar',
  'provider-booking-requests',
  'provider-confirmed-bookings',
  'provider-booking-history',
  'provider-manage-quotations',
  'provider-payments-earnings',
  'provider-budget-expenses',
  'provider-messages',
  'provider-notifications',
  'provider-reviews-ratings',
  'provider-business-reports',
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
      { key: 'provider-posts', labelKey: 'nav.provider.posts', route: '/provider/dashboard?workspace=services&view=posts', icon: 'BookOpen', permission: 'posts.manage_own', workspace: 'services', view: 'posts' },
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
    ],
  },
  {
    id: 'provider-quotations',
    labelKey: 'nav.provider.quotations',
    items: [
      { key: 'provider-manage-quotations', labelKey: 'nav.provider.manageQuotations', route: '/provider/dashboard?workspace=services&view=quotations', icon: 'FileText', permission: 'quotes.manage_own', workspace: 'services', view: 'quotations', capability: 'services' },
    ],
  },
  {
    id: 'provider-finance',
    labelKey: 'nav.provider.finance',
    items: [
      { key: 'provider-payments-earnings', labelKey: 'nav.provider.paymentsEarnings', route: '/provider/dashboard?workspace=services&view=payments', icon: 'WalletCards', permission: 'payments.view_own', workspace: 'services', view: 'payments', capability: 'services' },
      { key: 'provider-budget-expenses', labelKey: 'nav.provider.budgetExpenses', route: '/provider/dashboard?workspace=events&view=budget', icon: 'Calculator', permission: 'events.manage_own', workspace: 'events', view: 'budget', capability: 'events' },
    ],
  },
  {
    id: 'provider-communication',
    labelKey: 'nav.provider.communication',
    items: [
      { key: 'provider-messages', labelKey: 'nav.provider.messages', route: '/provider/dashboard?workspace=services&view=messages', icon: 'MessagesSquare', permission: 'messages.view', workspace: 'services', view: 'messages', capability: 'services' },
      { key: 'provider-notifications', labelKey: 'nav.provider.notifications', route: '/provider/dashboard?workspace=services&view=notifications', icon: 'Bell', permission: 'notifications.view_own', workspace: 'services', view: 'notifications', capability: 'services' },
      { key: 'provider-reviews-ratings', labelKey: 'nav.provider.reviewsRatings', route: '/provider/dashboard?workspace=services&view=reviews', icon: 'Star', permission: 'reviews.view_own', workspace: 'services', view: 'reviews', capability: 'services' },
    ],
  },
  {
    id: 'provider-reports',
    labelKey: 'nav.provider.reports',
    items: [
      { key: 'provider-business-reports', labelKey: 'nav.provider.businessReports', route: '/provider/dashboard?workspace=services&view=reports', icon: 'ChartNoAxesCombined', permission: 'dashboard.reports', workspace: 'services', view: 'reports', capability: 'services' },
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
