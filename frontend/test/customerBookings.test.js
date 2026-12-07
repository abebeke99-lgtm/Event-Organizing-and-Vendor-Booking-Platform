import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const componentSource = await readFile(new URL('../src/CustomerBookings.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/customerBookings.css', import.meta.url), 'utf8');

test('customer bookings requests the paginated, filtered API response contract', () => {
  assert.match(componentSource, /new URLSearchParams\(\{\s*page: String\(page\),\s*limit: String\(PAGE_SIZE\),\s*sort: filters\.sort,/);
  for (const parameter of ['status', 'dateFrom', 'dateTo', 'eventId', 'providerId', 'search']) {
    assert.ok(componentSource.includes(`params.set('${parameter}',`), `missing query parameter: ${parameter}`);
  }
  assert.match(componentSource, /response\.pagination/);
  assert.match(componentSource, /response\.summary/);
  assert.match(componentSource, /response\.filterOptions/);
});

test('customer booking actions use customer-scoped APIs and send required reasons', () => {
  assert.match(componentSource, /`\/customer\/bookings\/\$\{selected\.id\}\/cancel`/);
  assert.match(componentSource, /body: JSON\.stringify\(\{ reason: payload\.reason \}\)/);
  assert.match(componentSource, /`\/customer\/bookings\/\$\{selected\.id\}\/reschedule-request`/);
  assert.match(componentSource, /body: JSON\.stringify\(\{ scheduledDate: payload\.scheduledDate, reason: payload\.reason \}\)/);
  assert.match(componentSource, /api\('\/customer\/messages'/);
  assert.doesNotMatch(componentSource, /\/platform\/bookings\/\$\{(?:selected|booking)\.id\}\/status/);
  assert.match(componentSource, /cancelDialogOpen && <BookingActionDialog type="cancel"/);
  assert.doesNotMatch(componentSource, /window\.(?:confirm|prompt)\(/);
});

test('customer bookings expose the requested table, drawer actions, and status timeline', () => {
  for (const label of ['Reference', 'Service', 'Provider', 'Event', 'Date', 'Amount', 'Payment status', 'Booking status']) {
    assert.ok(componentSource.includes(`<th>${label}</th>`), `missing table column: ${label}`);
  }
  for (const label of ['Pay Now', 'Message provider', 'Reschedule request', 'Cancel booking', 'Leave a review']) {
    assert.ok(componentSource.includes(label), `missing booking action: ${label}`);
  }
  assert.match(componentSource, /detail\.timeline/);
  assert.match(componentSource, /detail\.providerContact/);
  assert.match(componentSource, /detail\.eventCoverImageUrl/);
  assert.match(componentSource, /booking\.serviceImageUrl/);
});

test('customer bookings match the reference with status tabs, five-row paging, and discovery banner', () => {
  assert.doesNotMatch(componentSource, /YOUR SERVICES/);
  assert.match(stylesSource, /\.customer-dashboard-shell:has\(\.customer-service-bookings\) \.dashboard-view-tabs/);
  assert.match(componentSource, /const PAGE_SIZE = 5/);
  for (const value of ['All Bookings', 'pending_group', 'confirmed_group', 'completed_group', 'cancelled_group']) {
    assert.ok(componentSource.includes(value), `missing quick status filter: ${value}`);
  }
  assert.match(componentSource, /customer-booking-status-tabs/);
  assert.match(componentSource, /Need to book more services\?/);
  assert.match(componentSource, /Explore Services/);
  assert.match(componentSource, /Date range/);
  assert.match(componentSource, /aria-label="Date from"/);
  assert.match(componentSource, /aria-label="Date to"/);
});

test('customer bookings include accessible loading, retry, empty, and mobile layouts', () => {
  assert.match(componentSource, /aria-label="Loading bookings"/);
  assert.match(componentSource, /Bookings could not be loaded/);
  assert.match(componentSource, /> Retry<\/button>/);
  assert.match(componentSource, /No bookings yet/);
  assert.match(componentSource, /customer-booking-mobile-list/);
  assert.match(componentSource, /customer-booking-mobile-badges/);
  assert.match(stylesSource, /@media \(max-width: 760px\)/);
  assert.match(stylesSource, /\.customer-booking-table-wrap\s*\{\s*display: none;/);
  assert.match(stylesSource, /\.customer-booking-mobile-list\s*\{\s*display: grid;/);
  assert.match(stylesSource, /\.customer-booking-status-tabs/);
  assert.match(stylesSource, /\.customer-booking-explore/);
});
