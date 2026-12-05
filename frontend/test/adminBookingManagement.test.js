import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const pageSource = await readFile(new URL('../src/AdminBookingManagement.jsx', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/adminBookingManagement.css', import.meta.url), 'utf8');

test('booking statuses remain tabs on the single admin booking page', () => {
  for (const label of ['All Bookings', 'Pending', 'Confirmed', 'Completed', 'Cancelled', 'Rejected']) {
    assert.ok(pageSource.includes(`label: '${label}'`));
  }
  assert.match(pageSource, /statusGroup: activeTab/);
  assert.match(pageSource, /response\.data\.summary/);
  assert.match(appSource, /items: \[\['bookings', 'nav\.admin\.allBookings'\]\]/);
  assert.doesNotMatch(appSource, /items:\s*\[[\s\S]{0,160}\['booking-status'/);
});

test('booking list, payment details, status actions, and export use authorized backend APIs', () => {
  for (const route of [
    "apiClient.get('/admin/bookings'",
    "apiClient.get('/admin/bookings/filters'",
    "apiClient.get(`/admin/bookings/${booking.id}`)",
    "apiClient.patch(`/admin/bookings/${modal.booking.id}/status`",
    "apiClient.post(`/admin/bookings/${modal.booking.id}/reschedule`",
    "apiClient.get('/admin/bookings/export'",
  ]) {
    assert.ok(pageSource.includes(route), route);
  }
  assert.match(pageSource, /permissions\.approve/);
  assert.match(pageSource, /permissions\.export/);
  assert.match(pageSource, /permissions\.manage/);
  assert.match(pageSource, /booking\.payment_count/);
  assert.match(pageSource, /response\.data\.data/);
  assert.doesNotMatch(pageSource, /mockBookings|fakeBookings|sampleBookings/);
});

test('booking tables, filters, cards, and modal adapt to smaller viewports', () => {
  assert.match(stylesSource, /@media \(max-width: 1050px\)/);
  assert.match(stylesSource, /@media \(max-width: 760px\)/);
  assert.match(stylesSource, /@media \(max-width: 480px\)/);
  assert.match(stylesSource, /\.admin-booking-table-scroll\s*\{\s*overflow-x:\s*auto/);
});
