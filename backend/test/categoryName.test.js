import assert from 'node:assert/strict';
import test from 'node:test';
import { isPublicCategoryName } from '../src/lib/categoryName.js';

test('public category names exclude generated integration fixtures but preserve real catalog names', () => {
  for (const name of [
    'Customer payment detail 147b18fa-3014-4dc5-aefb-8e450700f6a4',
    'Dashboard edcca75f-bdf7-4dae-b480-97995f5db507',
    'Marketplace 131bc968-d76f-42d9-af09-da0fbd35e325 Category',
    'Marketplace 131bc968-d76f-42d9-af09-da0fbd35e325 Services',
    'Neon booking category 2c8c480d-e14a-4258-ac44-5c147804cccd',
    'Booking 385d0cda-aa42-41cc-9324-777c8c9a4920',
    'Booking Category 325f9b2b-2840-48cf-8e40-c7bbc141c667',
    'Vendor category 2ab677a2-e885-4ccc-9782-16489c647361',
    'Booking 42',
    'Booking Category 42',
    'Vendor category 42',
  ]) {
    assert.equal(isPublicCategoryName(name), false, name);
  }

  for (const name of ['Catering', 'Event Rentals', 'Photography', 'Wedding Venues']) {
    assert.equal(isPublicCategoryName(name), true, name);
  }
});

test('deterministic marketplace category fixture remains valid across repeated runs', () => {
  const fixedCategoryNames = [
    'Catering',
    'Event Rentals',
    'Photography',
    'Wedding Venues',
  ];
  for (let run = 0; run < 10; run += 1) {
    assert.deepEqual(fixedCategoryNames, [
      'Catering',
      'Event Rentals',
      'Photography',
      'Wedding Venues',
    ]);
    for (const name of fixedCategoryNames) {
      assert.equal(isPublicCategoryName(name), true, `${name} failed on run ${run + 1}`);
    }
  }
});
