import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CUSTOMER_DASHBOARD_NAVIGATION,
  customerDashboardViewPath,
  getCustomerDashboardView,
} from '../src/customerNavigation.js';
import { publicMarketplaceMessages } from '../src/i18n/modules/publicMarketplace.js';

test('customer sidebar exposes only the requested destinations in order', () => {
  assert.deepEqual(CUSTOMER_DASHBOARD_NAVIGATION.map(({ id }) => id), [
    'overview',
    'updates',
    'vendors',
    'services',
    'categories',
    'events',
    'guests',
    'bookings',
    'tickets',
    'history',
    'favorites',
    'quotations',
    'payments',
    'reviews',
    'support',
    'profile',
  ]);
});

test('new customer sidebar labels are localized in English and Amharic', () => {
  assert.equal(publicMarketplaceMessages.en['nav.customer.posts'], 'Posts and Announcements');
  assert.equal(publicMarketplaceMessages.am['nav.customer.posts'], 'ልጥፎች እና ማስታወቂያዎች');
  assert.equal(publicMarketplaceMessages.en['nav.customer.payments'], 'Payments');
  assert.equal(publicMarketplaceMessages.en['nav.customer.myProfile'], 'My Profile');
  assert.equal(publicMarketplaceMessages.am['nav.customer.payments'], 'ክፍያዎች');
  assert.equal(publicMarketplaceMessages.am['nav.customer.myProfile'], 'የእኔ መገለጫ');
});

test('customer dashboard routes restore valid views and safely default invalid views', () => {
  for (const { id } of CUSTOMER_DASHBOARD_NAVIGATION) {
    const path = customerDashboardViewPath(id);
    assert.equal(path, `/customer/dashboard?view=${id}`);
    assert.equal(getCustomerDashboardView(new URL(path, 'https://eventhub.test').search), id);
  }

  assert.equal(getCustomerDashboardView('?view=not-a-customer-view'), 'overview');
  assert.equal(customerDashboardViewPath('admin'), null);
});

test('customer dashboard preserves existing internal destinations for in-page actions', () => {
  for (const view of ['services', 'vendors', 'events', 'support']) {
    assert.equal(getCustomerDashboardView(`?view=${view}`), view);
    assert.equal(customerDashboardViewPath(view), `/customer/dashboard?view=${view}`);
  }
});
