import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  CUSTOMER_DASHBOARD_NAVIGATION,
  customerDashboardViewPath,
  getCustomerDashboardWorkspaceView,
  getCustomerDashboardView,
  getCustomerDashboardMainMenuItem,
  customerDiscoverSearchPath,
} from '../src/customerNavigation.js';
import { publicMarketplaceMessages } from '../src/i18n/modules/publicMarketplace.js';
import { customerProductsMessages } from '../src/i18n/modules/customerProducts.js';
import { translate } from '../src/language.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const customerProductsSource = await readFile(new URL('../src/CustomerProductsManagement.jsx', import.meta.url), 'utf8');

test('customer sidebar has exactly nine ordered main destinations', () => {
  assert.deepEqual(CUSTOMER_DASHBOARD_NAVIGATION.map(({ mainItemId }) => mainItemId), [
    'overview',
    'discover',
    'events',
    'bookings',
    'payments',
    'products',
    'favorites',
    'support',
    'profile',
  ]);
  assert.equal(new Set(CUSTOMER_DASHBOARD_NAVIGATION.map(({ mainItemId }) => mainItemId)).size, 9);

  assert.deepEqual(CUSTOMER_DASHBOARD_NAVIGATION.map(({ labelKey }) => labelKey), [
    'nav.customer.groupDashboard',
    'nav.customer.groupDiscover',
    'nav.customer.groupEvents',
    'nav.customer.groupBookings',
    'nav.customer.groupPayments',
    'nav.customer.groupProducts',
    'nav.customer.groupEngagement',
    'nav.customer.groupSupport',
    'nav.customer.settings',
  ]);
  assert.deepEqual(CUSTOMER_DASHBOARD_NAVIGATION.map(({ items }) => items.map(({ labelKey }) => labelKey)), [
    ['nav.dashboard.overview'],
    ['nav.customer.groupDiscover', 'nav.customer.browseVendors', 'nav.customer.searchServices', 'nav.customer.serviceCategories', 'nav.customer.posts'],
    ['nav.customer.myEvents', 'nav.customer.guestList', 'nav.customer.myTickets'],
    ['nav.dashboard.myBookings', 'nav.customer.bookingHistory', 'nav.customer.requestQuotations'],
    ['nav.customer.payments', 'nav.customer.invoices', 'nav.customer.refunds'],
    ['nav.customer.groupProducts'],
    ['nav.customer.wishlist', 'nav.customer.reviews', 'nav.customer.messages', 'nav.dashboard.notifications'],
    ['nav.customer.support', 'nav.customer.complaints'],
    ['nav.customer.myProfile', 'nav.customer.settings', 'logout'],
  ]);
});

test('customer sidebar renders the nine destinations flat without duplicate group headings', () => {
  const sidebarStart = appSource.indexOf("<DashboardSidebar roleTitle={t('customerDashboard')");
  const sidebarEnd = appSource.indexOf('/>', sidebarStart);
  const sidebarInvocation = appSource.slice(sidebarStart, sidebarEnd);

  assert.ok(sidebarStart >= 0);
  assert.match(sidebarInvocation, /\bflat\b/);
  assert.match(appSource, /items: \[\[mainItemId, labelKey, customerSidebarGroupIcons\[id\],\s*id === 'engagement' \? engagementCounts\.messages \+ engagementCounts\.notifications : 0\]\]/);
  assert.match(appSource, /customerUser && !isFlat/);
  assert.equal(publicMarketplaceMessages.en['nav.customer.settings'], 'Settings');
  assert.equal(publicMarketplaceMessages.am['nav.customer.settings'], 'ቅንብሮች');
});

test('customer dashboard does not render the removed horizontal section navigation', () => {
  assert.doesNotMatch(appSource, /CustomerSectionNavigation/);
  assert.deepEqual(
    CUSTOMER_DASHBOARD_NAVIGATION.find(({ id }) => id === 'my-events').items.map(({ id }) => id),
    ['events', 'guests', 'tickets'],
  );
  assert.deepEqual(
    CUSTOMER_DASHBOARD_NAVIGATION.find(({ id }) => id === 'products').items.map(({ id }) => id),
    ['products'],
  );
});

test('customer top bar omits the duplicate page title and breadcrumb', () => {
  assert.doesNotMatch(appSource, /customer-topbar-heading|customerPageTitle|customerBreadcrumb/);
});

test('customer main destinations retain active highlighting for their existing views', () => {
  const expectedMainItems = new Map([
    ['overview', 'overview'],
    ['discover', 'discover'],
    ['vendors', 'discover'],
    ['services', 'discover'],
    ['categories', 'discover'],
    ['updates', 'discover'],
    ['events', 'events'],
    ['guests', 'events'],
    ['tickets', 'events'],
    ['bookings', 'bookings'],
    ['history', 'bookings'],
    ['quotations', 'bookings'],
    ['payments', 'payments'],
    ['invoices', 'payments'],
    ['refunds', 'payments'],
    ['products', 'products'],
    ['product-marketplace', 'products'],
    ['product-requests', 'products'],
    ['product-orders', 'products'],
    ['product-payments', 'products'],
    ['favorites', 'favorites'],
    ['reviews', 'favorites'],
    ['messages', 'favorites'],
    ['notifications', 'favorites'],
    ['support', 'support'],
    ['complaints', 'support'],
    ['profile', 'profile'],
    ['account-settings', 'profile'],
    ['logout', 'profile'],
  ]);
  for (const [view, mainItem] of expectedMainItems) {
    assert.equal(getCustomerDashboardMainMenuItem(view), mainItem);
  }
  assert.equal(getCustomerDashboardMainMenuItem('invalid'), 'overview');
});

test('customer sidebar labels are localized in English and Amharic', () => {
  assert.equal(publicMarketplaceMessages.en['nav.customer.posts'], 'Posts & Announcements');
  assert.equal(publicMarketplaceMessages.am['nav.customer.posts'], 'ልጥፎች እና ማስታወቂያዎች');
  assert.equal(publicMarketplaceMessages.en['nav.customer.payments'], 'Payments');
  assert.equal(publicMarketplaceMessages.en['nav.customer.myProfile'], 'My Profile');
  assert.equal(publicMarketplaceMessages.am['nav.customer.payments'], 'ክፍያዎች');
  assert.equal(publicMarketplaceMessages.am['nav.customer.myProfile'], 'የእኔ መገለጫ');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupDashboard'], 'Dashboard');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupDiscover'], 'Discover');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupEvents'], 'My Events');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupBookings'], 'Bookings');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupPayments'], 'Payments');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupProducts'], 'My Products');
  assert.equal(publicMarketplaceMessages.am['nav.customer.groupProducts'], 'የእኔ ምርቶች');
  assert.equal(translate('nav.customer.groupProducts', 'en'), 'My Products');
  assert.equal(translate('nav.customer.groupProducts', 'am'), 'የእኔ ምርቶች');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupEngagement'], 'Engagement');
  assert.equal(publicMarketplaceMessages.en['nav.customer.groupSupport'], 'Support');
  assert.equal(publicMarketplaceMessages.en['nav.customer.settings'], 'Settings');
  assert.equal(publicMarketplaceMessages.en['nav.customer.invoices'], 'Invoices & Receipts');
  assert.equal(publicMarketplaceMessages.en['nav.customer.refunds'], 'Refund Requests');
  assert.equal(publicMarketplaceMessages.en['nav.customer.complaints'], 'Complaints');
});

test('customer product management labels are available in English and Amharic', () => {
  assert.deepEqual(
    Object.keys(customerProductsMessages.am).sort(),
    Object.keys(customerProductsMessages.en).sort(),
  );
  assert.equal(translate('customerProducts.title', 'en'), 'My Products');
  assert.equal(translate('customerProducts.title', 'am'), 'የእኔ ምርቶች');
  assert.equal(translate('customerProducts.overview', 'en'), 'My Products Overview');
  assert.equal(translate('customerProducts.overview', 'am'), 'የምርቶቼ አጠቃላይ እይታ');
  assert.match(customerProductsSource, /\/customer\/products/);
  assert.match(customerProductsSource, /\/customer\/product-categories/);
  assert.match(customerProductsSource, /\/image/);
});

test('customer dashboard routes restore valid views and safely default invalid views', () => {
  for (const { items } of CUSTOMER_DASHBOARD_NAVIGATION) {
    for (const { id } of items) {
      if (id === 'logout') {
        assert.equal(customerDashboardViewPath(id), null);
        continue;
      }

      const path = customerDashboardViewPath(id);
      assert.equal(path, `/customer/dashboard?view=${id}`);
      assert.equal(getCustomerDashboardView(new URL(path, 'https://eventhub.test').search), id);
    }
  }

  assert.equal(getCustomerDashboardView('?view=not-a-customer-view'), 'overview');
  assert.equal(getCustomerDashboardView('?view=logout'), 'overview');
  assert.equal(customerDashboardViewPath('admin'), null);
  for (const view of ['product-marketplace', 'product-requests', 'product-orders', 'product-payments']) {
    assert.equal(getCustomerDashboardView(`?view=${view}`), view);
    assert.equal(customerDashboardViewPath(view), `/customer/dashboard?view=${view}`);
  }
});

test('customer dashboard preserves existing internal destinations for in-page actions', () => {
  for (const view of ['services', 'vendors', 'events', 'support']) {
    assert.equal(getCustomerDashboardView(`?view=${view}`), view);
    assert.equal(customerDashboardViewPath(view), `/customer/dashboard?view=${view}`);
  }
});

test('customer submenu aliases keep their current workspace destinations', () => {
  assert.equal(getCustomerDashboardWorkspaceView('invoices'), 'payments');
  assert.equal(getCustomerDashboardWorkspaceView('refunds'), 'payments');
  assert.equal(getCustomerDashboardWorkspaceView('complaints'), 'support');
  assert.equal(getCustomerDashboardWorkspaceView('tickets'), 'tickets');
});

test('customer global search opens Discover while preserving filters and encoding the query', () => {
  assert.equal(
    customerDiscoverSearchPath('wedding venue', '?type=events&category=wedding&location=Addis+Ababa'),
    '/customer/dashboard?type=events&category=wedding&location=Addis+Ababa&view=discover&q=wedding+venue',
  );
  assert.equal(
    customerDiscoverSearchPath('', '?view=bookings&q=old-search&page=2'),
    '/customer/dashboard?view=discover&page=2',
  );
});
