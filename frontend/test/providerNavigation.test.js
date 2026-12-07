import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getAuthorizedProviderNavigationItems,
  getProviderDashboardSectionId,
  providerNavigation,
  PROVIDER_DASHBOARD_SECTIONS,
  PROVIDER_NAVIGATION_KEYS,
} from '../src/providerNavigation.js';
import { publicMarketplaceMessages } from '../src/i18n/modules/publicMarketplace.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('provider route catalog retains its existing groups and all internal destinations', () => {
  assert.equal(providerNavigation.length, 9);
  const items = providerNavigation.flatMap((group) => group.items);
  assert.equal(items.length, 31);
  assert.deepEqual(items.map((item) => item.key), [...PROVIDER_NAVIGATION_KEYS]);
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
  for (const key of [
    'provider-overview', 'provider-my-events', 'provider-event-calendar', 'provider-find-services',
    'provider-saved-services', 'provider-guest-management', 'provider-business-profile',
    'provider-vendor-verification', 'provider-my-services', 'provider-posts',
    'provider-pricing-packages', 'provider-availability-calendar', 'provider-booking-requests',
    'provider-confirmed-bookings', 'provider-booking-history', 'provider-manage-quotations',
    'provider-payments-earnings', 'provider-budget-expenses', 'provider-messages',
    'provider-notifications', 'provider-customer-management', 'provider-reviews-ratings', 'provider-support', 'provider-business-reports',
    'provider-profile-settings', 'provider-account-settings',
  ]) assert.ok(items.some((item) => item.key === key), `${key} should remain available`);
  assert.deepEqual(items.find((item) => item.key === 'provider-posts'), {
    key: 'provider-posts',
    labelKey: 'nav.provider.posts',
    route: '/provider/dashboard?workspace=services&view=posts',
    icon: 'BookOpen',
    permission: 'posts.manage_own',
    workspace: 'services',
    view: 'posts',
  });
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

test('provider sidebar has exactly ten flat sections in the approved order', () => {
  assert.deepEqual(PROVIDER_DASHBOARD_SECTIONS.map(({ labelKey, icon }) => [labelKey, icon]), [
    ['nav.provider.dashboard', 'LayoutDashboard'],
    ['nav.provider.eventManagement', 'CalendarDays'],
    ['nav.provider.serviceManagement', 'BriefcaseBusiness'],
    ['nav.provider.bookingManagement', 'ClipboardList'],
    ['nav.provider.customerManagement', 'Users'],
    ['nav.provider.financialManagement', 'WalletCards'],
    ['nav.provider.businessManagement', 'Building2'],
    ['nav.provider.reports', 'ChartNoAxesCombined'],
    ['nav.provider.support', 'LifeBuoy'],
    ['nav.provider.settings', 'Settings'],
  ]);
  assert.equal(new Set(PROVIDER_DASHBOARD_SECTIONS.map(({ id }) => id)).size, 10);
  assert.match(appSource, /const groups = providerSections\.map\(\(section\) => \(\{[\s\S]*?items: \[\[section\.id, section\.labelKey, iconMap\[section\.icon\]/);
  assert.match(appSource, /activePage=\{unavailableSection \|\| getProviderDashboardSectionId\(workspace, view\)\}/);
  assert.match(appSource, /<ProviderSectionNavigation/);
  assert.match(appSource, /onNavigatePublic\(section\.externalPath\)/);
  const providerDashboardStart = appSource.indexOf('function ProviderDashboard(');
  const providerDashboardEnd = appSource.indexOf('function Overview(', providerDashboardStart);
  const providerDashboardSource = appSource.slice(providerDashboardStart, providerDashboardEnd);
  assert.match(providerDashboardSource, /\bflat\r?\n\s+\/>/);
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
  assert.equal(getProviderDashboardSectionId('events', 'guests'), 'provider-section-events');
  assert.equal(getProviderDashboardSectionId('services', 'pricing'), 'provider-section-services');
  assert.equal(getProviderDashboardSectionId('events', 'bookings'), 'provider-section-bookings');
  assert.equal(getProviderDashboardSectionId('services', 'messages'), 'provider-section-customers');
  assert.equal(getProviderDashboardSectionId('events', 'budget'), 'provider-section-finances');
  assert.equal(getProviderDashboardSectionId('services', 'verification'), 'provider-section-business');
  assert.equal(getProviderDashboardSectionId('events', 'reports'), 'provider-section-reports');
  assert.equal(getProviderDashboardSectionId('services', 'support'), 'provider-section-support');
  assert.equal(getProviderDashboardSectionId('events', 'support'), 'provider-section-support');
  assert.equal(getProviderDashboardSectionId('services', 'account'), 'provider-section-account');
});

test('provider account settings are the default settings destination', () => {
  const settingsSection = PROVIDER_DASHBOARD_SECTIONS.find(({ id }) => id === 'provider-section-account');
  assert.equal(settingsSection.defaultItemKey, 'provider-account-settings');
  assert.deepEqual(settingsSection.itemKeys, ['provider-profile-settings', 'provider-account-settings']);
});

test('provider navigation labels exist in English and Amharic', () => {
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
