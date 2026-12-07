import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderBookingManagement.jsx', import.meta.url),
  'utf8',
);
const styleSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderBookingManagement.css', import.meta.url),
  'utf8',
);
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('provider booking management loads real provider endpoints and renders filters, table, calendar, and drawer', () => {
  for (const endpoint of [
    "apiClient.get('/provider/bookings'",
    'apiClient.get(`/provider/bookings/${selectedId}`',
    'apiClient.post(`/provider/bookings/${selectedBooking.id}/${action}`',
    "apiClient.post('/vendor/messages'",
  ]) assert.ok(componentSource.includes(endpoint));
  for (const label of [
    'Booking Management',
    'New Requests',
    'Confirmed',
    'Completed',
    'Cancelled',
    'Reference',
    'Customer',
    'Service',
    'Event date',
    'Amount',
    'Payment status',
    'Booking status',
    'Status Timeline',
    'Payment Information',
    'Propose new date',
    'Mark as completed',
    'Cancel booking',
  ]) assert.ok(componentSource.includes(label));
  assert.match(componentSource, /className=\{`provider-booking-drawer/);
  assert.match(componentSource, /aria-label="Booking details"/);
  assert.match(componentSource, /Message customer/);
  assert.match(componentSource, /aria-label="Filter by service"/);
  assert.match(componentSource, /aria-label="Filter by payment status"/);
  assert.match(appSource, /workspace === 'services' && view === 'requests'\s*\?\s*<ProviderBookingManagement/);
});

test('provider booking management includes retry, skeleton, empty state, and mobile cards', () => {
  assert.match(componentSource, /provider-booking-error/);
  assert.match(componentSource, /provider-booking-empty/);
  assert.match(componentSource, /aria-label="Loading bookings"/);
  assert.match(styleSource, /@media \(max-width: 760px\)/);
  assert.match(styleSource, /\.provider-booking-table tbody \{ display: grid;/);
  assert.match(styleSource, /grid-template-columns: minmax\(0, 1fr\) minmax\(300px, 340px\)/);
  assert.match(styleSource, /provider-booking-drawer:not\(\.is-empty\)/);
  assert.match(styleSource, /prefers-reduced-motion/);
});
