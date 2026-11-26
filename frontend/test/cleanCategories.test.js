import test from 'node:test';
import assert from 'node:assert/strict';
import cleanCategories from '../src/utils/cleanCategories.js';

test('cleanCategories removes generated, UUID, empty, and duplicate category names', () => {
  const categories = cleanCategories([
    { id: 1, name: 'Entertainment' },
    { id: 2, name: ' entertainment ' },
    { id: 3, name: 'Event Venues' },
    { id: 4, name: 'Booking Category 42' },
    { id: 5, name: 'Vendor category 7' },
    { id: 6, name: 'Vendor 8f4c19ae-4923-4f3d-b8f1-81c99ee42c4c', slug: 'vendor' },
    { id: 7, name: 'Clean name', slug: '8f4c19ae-4923-4f3d-b8f1-81c99ee42c4c' },
    { id: 8, name: '   ' },
  ]);

  assert.deepEqual(categories.map(({ id }) => id), [1, 3]);
  assert.equal(categories[0].name, 'Entertainment');
});

test('cleanCategories keeps populated categories in API order and sorts the rest by name', () => {
  const categories = cleanCategories([
    { name: 'Zulu', vendorCount: 0 },
    { name: 'Popular first', vendorCount: 3 },
    { name: 'Alpha', vendorCount: 0 },
    { name: 'Popular second', vendor_count: 1 },
  ]);

  assert.deepEqual(categories.map(({ name }) => name), [
    'Popular first',
    'Popular second',
    'Alpha',
    'Zulu',
  ]);
});
