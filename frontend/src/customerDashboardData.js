const ENDPOINTS_BY_VIEW = {
  overview: ['dashboard/overview'],
  'browse-events': [],
  vendors: ['categories', 'favorites', 'events'],
  services: ['categories', 'favorites', 'events', 'saved-services'],
  categories: [],
  bookings: [],
  history: [],
  events: [],
  guests: ['events'],
  tickets: [],
  favorites: [],
  quotations: ['quotations'],
  payments: [],
  invoices: [],
  refunds: [],
  messages: [],
  reviews: [],
  notifications: [],
  support: [],
  complaints: [],
  profile: ['profile'],
  'account-settings': ['profile'],
};

export function getCustomerDashboardEndpoints(view) {
  return ENDPOINTS_BY_VIEW[view] || [];
}

export function createCustomerDashboardOverviewRequests(api, owner, signal, requestDashboardData) {
  const [overviewEndpoint, ...secondaryEndpoints] = getCustomerDashboardEndpoints('overview');
  const overview = requestDashboardData(
    api,
    owner,
    `/customer/${overviewEndpoint}`,
    signal,
  );
  const secondary = Promise.allSettled(secondaryEndpoints.map((endpoint) => (
    requestDashboardData(api, owner, `/customer/${endpoint}`, signal)
  )));

  return { overview, secondary, secondaryEndpoints };
}
