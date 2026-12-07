import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDiscoverQuery,
  DEFAULT_DISCOVER_FILTERS,
  discoverFavoritePath,
  readDiscoverFilters,
} from '../src/customerDiscoverUtils.js';

test('discover filter state round-trips through URL query params', () => {
  const filters = readDiscoverFilters('?view=discover&type=services&q=floral&dateFrom=2026-08-01&minPrice=200&page=3');
  assert.equal(filters.type, 'services');
  assert.equal(filters.q, 'floral');
  assert.equal(filters.dateFrom, '2026-08-01');
  assert.equal(filters.minPrice, '200');
  assert.equal(filters.page, '3');
  const query = new URLSearchParams(buildDiscoverQuery(filters));
  assert.equal(query.get('type'), 'services');
  assert.equal(query.get('q'), 'floral');
  assert.equal(query.get('page'), '3');
});

test('discover query keeps API defaults and safely encodes search text', () => {
  const query = new URLSearchParams(buildDiscoverQuery(DEFAULT_DISCOVER_FILTERS, 'wedding & music'));
  assert.equal(query.get('type'), 'all');
  assert.equal(query.get('pageSize'), '9');
  assert.equal(query.get('q'), 'wedding & music');
});

test('favorite route uses typed item IDs to prevent cross-kind collisions', () => {
  assert.equal(discoverFavoritePath({ itemKey: 'service:31' }), '/customer/favorites/service%3A31');
});
