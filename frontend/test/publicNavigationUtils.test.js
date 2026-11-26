import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicNavigationMenu,
  getEventCategoryTranslationKey,
  getListingFiltersFromPath,
  isMenuItemActive,
  navigateAndCloseMenu,
  routeIsActive,
  updateOpenMenuPath,
  validateCategoryName,
} from '../src/publicNavigationUtils.js';

test('public navigation keeps only core pages and removes all dropdown menus', () => {
  const menu = buildPublicNavigationMenu();
  assert.deepEqual(menu.map((item) => item.label), ['Home', 'About Us', 'Contact Us']);
  assert.deepEqual(menu.map((item) => item.key), ['home', 'about', 'contact']);
  assert.deepEqual(menu.map((item) => item.path), ['/', '/about', '/contact']);
  assert.ok(menu.every((item) => !item.children?.length && !item.expandable));
  assert.equal(menu.some((item) => ['vendors', 'events', 'services', 'categories', 'discover'].includes(item.key)), false);
  assert.equal(getEventCategoryTranslationKey('Conference'), 'nav.eventCategories.conference');
});

test('route matching, menu state, and navigation preserve existing behavior', () => {
  assert.equal(routeIsActive('/', '/?section=updates'), true);
  assert.equal(routeIsActive('/events', '/events?filter=free'), true);
  assert.equal(routeIsActive('/events?filter=free', '/events?filter=upcoming'), false);
  assert.equal(isMenuItemActive('/about', '/about/mission-vision'), false);
  assert.equal(isMenuItemActive('/events?filter=upcoming', '/events?filter=upcoming&page=2'), true);
  assert.deepEqual(updateOpenMenuPath([], '0:services'), ['0:services']);
  assert.deepEqual(updateOpenMenuPath(['0:services'], '1:category'), ['0:services', '1:category']);
  assert.deepEqual(updateOpenMenuPath(['0:services', '1:category'], 'parent'), ['0:services']);
  assert.deepEqual(updateOpenMenuPath(['0:services'], ''), []);

  const calls = [];
  navigateAndCloseMenu('/vendors?focus=search', () => calls.push('close'), (path) => calls.push(path));
  assert.deepEqual(calls, ['close', '/vendors?focus=search']);
});

test('listing filter parsing and category-name validation remain stable', () => {
  assert.equal(getListingFiltersFromPath('/vendors?category=cake-and-bakery').category, 'cake-and-bakery');
  assert.equal(getListingFiltersFromPath('/events?filter=upcoming').status, 'upcoming');
  assert.equal(getListingFiltersFromPath('/events?filter=upcoming&priceFilter=free').priceFilter, 'free');
  assert.equal(validateCategoryName('  Café  '), '');
  assert.match(validateCategoryName('ss'), /at least 3/);
  assert.match(validateCategoryName('123'), /at least one letter/);
});
