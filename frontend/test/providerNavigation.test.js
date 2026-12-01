import test from 'node:test';
import assert from 'node:assert/strict';
import { providerNavigation, PROVIDER_NAVIGATION_KEYS } from '../src/providerNavigation.js';
import { publicMarketplaceMessages } from '../src/i18n/modules/publicMarketplace.js';

test('provider navigation has exactly nine ordered groups and 24 items', () => {
  assert.equal(providerNavigation.length, 9);
  const items = providerNavigation.flatMap((group) => group.items);
  assert.equal(items.length, 24);
  assert.deepEqual(items.map((item) => item.key), [...PROVIDER_NAVIGATION_KEYS]);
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

test('provider navigation labels exist in English and Amharic', () => {
  const labelKeys = providerNavigation.flatMap((group) => [
    group.labelKey,
    ...group.items.map((item) => item.labelKey),
  ]);
  for (const language of ['en', 'am']) {
    for (const key of labelKeys) assert.ok(publicMarketplaceMessages[language][key], `${language} missing ${key}`);
  }
});
