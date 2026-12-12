import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getAuthorizedProviderNavigationItems,
  getProviderSectionDefaultDestination,
  getProviderDashboardSectionId,
  providerNavigation,
  PROVIDER_DASHBOARD_SECTIONS,
  resolveProviderDashboardSelection,
  PROVIDER_NAVIGATION_KEYS,
} from '../src/providerNavigation.js';
import { publicMarketplaceMessages } from '../src/i18n/modules/publicMarketplace.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('provider route catalog retains its existing groups and all internal destinations', () => {
  assert.equal(providerNavigation.length, 9);
  const items = providerNavigation.flatMap((group) => group.items);
  assert.equal(items.length, 36);
  assert.deepEqual(items.map((item) => item.key), [...PROVIDER_NAVIGATION_KEYS]);
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
  for (const key of [
    'provider-overview', 'provider-my-events', 'provider-event-calendar', 'provider-find-services',
    'provider-saved-services', 'provider-guest-management', 'provider-business-profile',
    'provider-vendor-verification', 'provider-my-services', 'provider-my-products', 'provider-posts',
    'provider-pricing-packages', 'provider-availability-calendar', 'provider-booking-requests',
    'provider-confirmed-bookings', 'provider-booking-history', 'provider-product-requests',
    'provider-product-orders', 'provider-manage-quotations', 'provider-event-quotations',
    'provider-payments-earnings', 'provider-product-payments', 'provider-budget-expenses', 'provider-messages',
    'provider-notifications', 'provider-customer-management', 'provider-reviews-ratings', 'provider-support', 'provider-business-reports',
    'provider-profile-settings', 'provider-account-settings',
  ]) assert.ok(items.some((item) => item.key === key), `${key} should remain available`);
  assert.deepEqual(items.find((item) => item.key === 'provider-posts'), {
    key: 'provider-posts',
    labelKey: 'nav.admin.groupContentManagement',
    route: '/provider/new-post',
    icon: 'FileText',
    permission: 'posts.manage_own',
    workspace: 'services',
    view: 'posts',
  });
  assert.equal(items.find((item) => item.key === 'provider-my-products').icon, 'Package');
  assert.deepEqual(providerNavigation.map((group) => group.labelKey), [
    'nav.provider.dashboard',
    'nav.provider.eventManagement',
    'nav.provider.myBusiness',
    'nav.provider.bookings',
    'nav.provider.quotations',
    'nav.provider.finance',
    'nav.provider.communication',
    'nav.provider.reports',
    'nav.provider.settings',
  ]);
});

test('provider sidebar includes one standalone Content Management destination in the required order', () => {
  assert.deepEqual(PROVIDER_DASHBOARD_SECTIONS.map(({ labelKey, icon }) => [labelKey, icon]), [
    ['nav.provider.dashboard', 'LayoutDashboard'],
    ['nav.provider.eventOperationsManagement', 'CalendarRange'],
    ['nav.provider.customerManagement', 'Users'],
    ['nav.provider.financeBusinessManagement', 'BriefcaseBusiness'],
    ['nav.admin.groupContentManagement', 'FileText'],
    ['nav.provider.reports', 'ChartNoAxesCombined'],
    ['nav.provider.support', 'LifeBuoy'],
    ['nav.provider.settings', 'Settings'],
  ]);
  assert.equal(new Set(PROVIDER_DASHBOARD_SECTIONS.map(({ id }) => id)).size, 8);
  assert.equal(PROVIDER_DASHBOARD_SECTIONS.length, 8, 'the sidebar has eight navigation destinations');
  const sectionItemKeys = PROVIDER_DASHBOARD_SECTIONS.flatMap(({ itemKeys }) => itemKeys);
  const sectionViews = PROVIDER_DASHBOARD_SECTIONS.flatMap(({ views }) => views);
  assert.equal(new Set(sectionItemKeys).size, sectionItemKeys.length, 'management items should not be duplicated');
  assert.deepEqual(new Set(sectionItemKeys), new Set(PROVIDER_NAVIGATION_KEYS));
  assert.equal(new Set(sectionViews).size, sectionViews.length, 'dashboard views should belong to one section');
  assert.deepEqual(
    PROVIDER_DASHBOARD_SECTIONS.filter(({ id }) => id.startsWith('provider-section-') && ![
      'provider-section-dashboard', 'provider-section-reports', 'provider-section-support',
      'provider-section-account', 'provider-section-new-post',
    ].includes(id)).map(({ id }) => id),
    [
      'provider-section-event-operations',
      'provider-section-customers',
      'provider-section-finance-business',
    ],
  );
  assert.equal(
    PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-event-operations').itemKeys.length,
    20,
  );
  const customerSection = PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-customers');
  const customerDestinationLabels = customerSection.itemKeys.map((key) => (
    providerNavigation.flatMap(({ items }) => items).find((item) => item.key === key)?.labelKey
  ));
  assert.equal(new Set(customerDestinationLabels).size, customerDestinationLabels.length);
  assert.deepEqual(customerSection.itemKeys, [
    'provider-customer-management',
    'provider-messages',
    'provider-notifications',
    'provider-reviews-ratings',
  ]);
  assert.ok(PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-event-operations')
    .itemKeys.includes('provider-event-messages'));
  assert.equal(
    PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-finance-business').itemKeys.length,
    5,
  );
  assert.match(appSource, /const groups = providerSections\.map\(\(section\) => \(\{[\s\S]*?items: \[\[section\.id, section\.labelKey, iconMap\[section\.icon\]/);
  assert.match(appSource, /activePage=\{unavailableSection \|\| getProviderDashboardSectionId\(workspace, view\)\}/);
  assert.match(appSource, /<ProviderSectionNavigation/);
  assert.match(appSource, /onProviderSearch=\{handleProviderModuleSearch\}/);
  assert.match(appSource, /authorizedItemKeys=\{availableProviderItems\.map\(\(item\) => item\.key\)\}/);
  assert.doesNotMatch(appSource, /provider-dashboard-section-tabs/);
  assert.match(appSource, /className="provider-section-heading"/);
  assert.match(appSource, /onNavigatePublic\(section\.externalPath\)/);
  const providerDashboardStart = appSource.indexOf('function ProviderDashboard(');
  const providerDashboardEnd = appSource.indexOf('function Overview(', providerDashboardStart);
  const providerDashboardSource = appSource.slice(providerDashboardStart, providerDashboardEnd);
  assert.match(providerDashboardSource, /\bflat\r?\n\s+\/>/);
  assert.match(providerDashboardSource, /item\.key === 'provider-overview' \? fallbackWorkspace : item\.workspace/);
  assert.doesNotMatch(providerDashboardSource, /ChevronDown|nav-group-toggle|toggleGroup/);
});

test('provider internal destinations remain separated by capabilities and permissions', () => {
  const organizer = {
    providerCapabilities: { events: true, services: false },
    permissions: [
      'dashboard.view', 'events.view_own', 'events.manage_own', 'services.view',
      'favorites.manage_own', 'bookings.view_own', 'quotes.manage_own', 'messages.view',
      'notifications.view_own', 'dashboard.reports', 'profile.view', 'profile.edit',
      'support.tickets.view_own',
    ],
  };
  const vendor = {
    providerCapabilities: { events: false, services: true },
    permissions: [
      'dashboard.view', 'vendors.manage_own', 'vendors.view_own', 'services.manage_own',
      'posts.manage_own', 'bookings.view_own', 'quotes.manage_own', 'payments.view_own',
      'messages.view', 'notifications.view_own', 'reviews.view_own', 'dashboard.reports',
      'profile.view', 'profile.edit',
      'support.tickets.view_own',
    ],
  };
  const organizerItems = getAuthorizedProviderNavigationItems(organizer);
  const vendorItems = getAuthorizedProviderNavigationItems(vendor);
  const organizerKeys = organizerItems.map(({ key }) => key);
  const vendorKeys = vendorItems.map(({ key }) => key);

  assert.ok(organizerKeys.includes('provider-my-events'));
  assert.ok(organizerKeys.includes('provider-event-bookings'));
  assert.ok(organizerKeys.includes('provider-event-quotations'));
  assert.ok(organizerKeys.includes('provider-event-messages'));
  assert.ok(organizerKeys.includes('provider-event-reports'));
  assert.ok(!organizerKeys.includes('provider-my-services'));
  assert.ok(vendorKeys.includes('provider-my-services'));
  assert.ok(vendorKeys.includes('provider-booking-requests'));
  assert.ok(vendorKeys.includes('provider-payments-earnings'));
  assert.ok(vendorKeys.includes('provider-reviews-ratings'));
  assert.ok(!vendorKeys.includes('provider-my-events'));
  assert.deepEqual(
    getAuthorizedProviderNavigationItems({ providerCapabilities: { events: true }, permissions: ['dashboard.view'] })
      .map(({ key }) => key),
    ['provider-overview'],
  );
});

test('provider views retain their approved main-section active state', () => {
  assert.equal(getProviderDashboardSectionId('events', 'overview'), 'provider-section-dashboard');
  assert.equal(getProviderDashboardSectionId('events', 'guests'), 'provider-section-event-operations');
  assert.equal(getProviderDashboardSectionId('services', 'pricing'), 'provider-section-event-operations');
  assert.equal(getProviderDashboardSectionId('events', 'bookings'), 'provider-section-event-operations');
  assert.equal(getProviderDashboardSectionId('services', 'messages'), 'provider-section-customers');
  assert.equal(getProviderDashboardSectionId('events', 'messages'), 'provider-section-event-operations');
  assert.equal(getProviderDashboardSectionId('events', 'notifications'), 'provider-section-event-operations');
  assert.equal(getProviderDashboardSectionId('events', 'budget'), 'provider-section-finance-business');
  assert.equal(getProviderDashboardSectionId('services', 'verification'), 'provider-section-finance-business');
  assert.equal(getProviderDashboardSectionId('services', 'posts'), 'provider-section-new-post');
  assert.equal(getProviderDashboardSectionId('events', 'reports'), 'provider-section-reports');
  assert.equal(getProviderDashboardSectionId('services', 'support'), 'provider-section-support');
  assert.equal(getProviderDashboardSectionId('events', 'support'), 'provider-section-support');
  assert.equal(getProviderDashboardSectionId('services', 'account'), 'provider-section-account');
});

test('each provider sidebar section opens its own authorized default destination', () => {
  const capabilities = { hasEventCapability: true, hasServiceCapability: true };
  const authorizedItems = getAuthorizedProviderNavigationItems({
    providerCapabilities: { events: true, services: true },
    permissions: ['*'],
  });
  const expectedDestinations = [
    ['provider-section-dashboard', 'events', 'overview'],
    ['provider-section-event-operations', 'events', 'events'],
    ['provider-section-customers', 'services', 'customers'],
    ['provider-section-finance-business', 'services', 'payments'],
    ['provider-section-new-post', 'services', 'posts'],
    ['provider-section-reports', 'events', 'reports'],
    ['provider-section-support', 'services', 'support'],
    ['provider-section-account', 'services', 'account'],
  ];

  for (const [sectionId, workspace, view] of expectedDestinations) {
    const destination = getProviderSectionDefaultDestination(sectionId, authorizedItems, capabilities);
    assert.deepEqual(destination, { workspace, view }, `${sectionId} should open its mapped page`);
    assert.equal(getProviderDashboardSectionId(destination.workspace, destination.view), sectionId);
  }

  assert.equal(getProviderSectionDefaultDestination('provider-section-dashboard', [], capabilities), null);
  assert.equal(getProviderSectionDefaultDestination('provider-section-support', [], capabilities), null);
  const eventOnlyItems = getAuthorizedProviderNavigationItems({
    providerCapabilities: { events: true, services: false },
    permissions: ['*'],
  });
  assert.deepEqual(
    getProviderSectionDefaultDestination('provider-section-finance-business', eventOnlyItems, {
      hasEventCapability: true,
      hasServiceCapability: false,
    }),
    { workspace: 'events', view: 'budget' },
  );
  const serviceOnlyItems = getAuthorizedProviderNavigationItems({
    providerCapabilities: { events: false, services: true },
    permissions: ['*'],
  });
  assert.deepEqual(
    getProviderSectionDefaultDestination('provider-section-event-operations', serviceOnlyItems, {
      hasEventCapability: false,
      hasServiceCapability: true,
    }),
    { workspace: 'services', view: 'services' },
  );
  assert.deepEqual(
    resolveProviderDashboardSelection('?workspace=services&view=services', { hasEventCapability: true }),
    { workspace: 'events', view: 'overview' },
  );
  assert.deepEqual(
    resolveProviderDashboardSelection('?workspace=invalid&view=services', { hasEventCapability: true }),
    { workspace: 'events', view: 'overview' },
  );
  assert.deepEqual(
    resolveProviderDashboardSelection('?view=services', { hasEventCapability: true }),
    { workspace: 'events', view: 'services' },
  );
});

test('provider URLs resolve independently and navigation follows browser history', () => {
  const capabilities = { hasEventCapability: true, hasServiceCapability: true };
  const providerDashboardStart = appSource.indexOf('function ProviderDashboard(');
  const providerDashboardSource = appSource.slice(
    providerDashboardStart,
    appSource.indexOf('function Overview(', providerDashboardStart),
  );
  const destinations = providerNavigation.flatMap((group) => group.items);

  for (const item of destinations) {
    const selection = resolveProviderDashboardSelection(
      item.route === '/provider/new-post' ? item.route : new URL(item.route, 'http://localhost').search,
      capabilities,
    );
    assert.deepEqual(selection, { workspace: item.workspace, view: item.view }, `${item.key} URL`);
    assert.ok(
      PROVIDER_DASHBOARD_SECTIONS.some(
        (section) => section.id === getProviderDashboardSectionId(selection.workspace, selection.view),
      ),
      `${item.key} should map to one active sidebar section`,
    );
  }
  assert.deepEqual(
    resolveProviderDashboardSelection('/provider/new-post', { hasEventCapability: true }),
    { workspace: 'events', view: 'posts' },
  );

  assert.match(providerDashboardSource, /window\.history\.pushState/);
  assert.match(providerDashboardSource, /window\.addEventListener\('popstate',\s*syncProviderDashboardRoute\)/);
  assert.match(providerDashboardSource, /<ProviderServicesWorkspace/);
  assert.match(providerDashboardSource, /<ProviderEventsWorkspace/);
  assert.match(providerDashboardSource, /'products', 'product-requests', 'product-orders', 'product-payments'/);
  assert.match(providerDashboardSource, /<ProviderProductMarketplace api=\{api\} view=\{view\}\/>/);
  assert.match(providerDashboardSource, /: workspace === 'services'\s*\? <ProviderServicesWorkspace/);
  assert.match(providerDashboardSource, /: <ProviderEventsWorkspace/);
  assert.equal((providerDashboardSource.match(/\{content\}/g) || []).length, 1);
});

test('provider account settings are the default settings destination', () => {
  const settingsSection = PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-account');
  assert.equal(settingsSection.defaultItemKey, 'provider-account-settings');
  assert.deepEqual(settingsSection.itemKeys, ['provider-profile-settings', 'provider-account-settings']);
});

test('provider navigation labels exist in English and Amharic', () => {
  assert.equal(publicMarketplaceMessages.en['nav.provider.newPost'], 'New Post');
  assert.ok(publicMarketplaceMessages.am['nav.provider.newPost']);
  assert.equal(publicMarketplaceMessages.en['nav.provider.eventOperationsManagement'], 'Event & Operations Management');
  assert.equal(publicMarketplaceMessages.en['nav.provider.financeBusinessManagement'], 'Finance & Business Management');
  assert.equal(publicMarketplaceMessages.en['nav.provider.serviceQuotations'], 'Service Quotations');
  assert.equal(publicMarketplaceMessages.en['nav.provider.eventQuotations'], 'Event Quotations');
  assert.notEqual(
    publicMarketplaceMessages.en['nav.provider.serviceQuotations'],
    publicMarketplaceMessages.en['nav.provider.eventQuotations'],
  );
  const labelKeys = [
    ...providerNavigation.flatMap((group) => [
      group.labelKey,
      ...group.items.map((item) => item.labelKey),
    ]),
    ...PROVIDER_DASHBOARD_SECTIONS.map(({ labelKey }) => labelKey),
    'providerSectionNoAccess',
  ];
  for (const language of ['en', 'am']) {
    for (const key of labelKeys) assert.ok(publicMarketplaceMessages[language][key], `${language} missing ${key}`);
  }
});
