import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { translateText } from '../src/language.js';

const pageSource = await readFile(new URL('../src/ProviderEventManagement.jsx', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../src/ProviderEventWorkspace.jsx', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerEventManagement.css', import.meta.url), 'utf8');

test('provider event management includes the requested status tabs, filters, table and calendar', () => {
  for (const label of ['All events', 'Upcoming', 'Ongoing', 'Completed', 'Drafts', 'Cancelled', 'Archived']) assert.ok(pageSource.includes(label));
  for (const label of ['Category', 'Start date filter', 'End date filter', 'Event layout']) assert.ok(pageSource.includes(label));
  for (const label of ['Date / Time', 'Location', 'Capacity', 'Booked', 'Price', 'Actions']) assert.ok(pageSource.includes(label));
  assert.match(pageSource, /EventCalendar events=\{events\}/);
  assert.match(pageSource, /Create your first event/);
  assert.match(pageSource, /Events could not be loaded/);
  assert.match(pageSource, /onClick=\{loadEvents\}/);
  assert.match(pageSource, /provider-event-metrics/);
  assert.match(pageSource, /provider-event-grid/);
  assert.match(pageSource, /aria-label=\{t\('Refresh events'\)\}/);
  assert.match(pageSource, /value=\{sort\}/);
  assert.match(pageSource, /Date: earliest first/);
  assert.match(pageSource, /Date: latest first/);
});

test('empty provider event state opens the shared create form without an event argument', () => {
  assert.match(pageSource, /Create your first event[\s\S]*?onClick=\{\(\) => openForm\(\)\}/);
  assert.doesNotMatch(pageSource, /onClick=\{openCreate\}/);
});

test('provider event form supports validation, image upload and ordered cover selection', () => {
  assert.match(pageSource, /Basic info', 'Date, time and location', 'Capacity and pricing', 'Images', 'Review and publish/);
  assert.match(pageSource, /A new event must start in the future/);
  assert.match(pageSource, /End date and time must be after the start/);
  assert.match(pageSource, /image\/jpeg,image\/png,image\/webp/);
  assert.match(pageSource, /\/provider\/events\/\$\{savedEvent\.id\}\/media\/order/);
  assert.match(pageSource, /t\('Move image up'\)/);
  assert.match(pageSource, /Save as draft/);
  assert.match(pageSource, /Submit for review/);
  assert.match(pageSource, /Add ticket type/);
  assert.match(pageSource, /Ticket capacity/);
});

test('provider event details expose booking attendance, analytics, search, export, and cancellation confirmation', () => {
  assert.match(pageSource, /Event Attendance/);
  assert.match(pageSource, /Event Analytics/);
  assert.match(pageSource, /provider-event-attendee-filters/);
  assert.match(pageSource, /getEventAnalytics/);
  assert.match(pageSource, /Daily registrations and check-ins/);
  assert.match(pageSource, /Check in/);
  assert.match(pageSource, /Check out/);
  assert.match(pageSource, /Export CSV/);
  assert.match(pageSource, /Paid ticket revenue/);
  assert.match(pageSource, /detail\.history\.map/);
  assert.match(pageSource, /role="dialog"/);
  assert.match(pageSource, /Customers with bookings will be notified/);
  assert.match(pageSource, /refunds are not processed automatically/i);
});

test('provider dashboard routes its events section to the event management page', () => {
  assert.match(workspaceSource, /view === 'events' \|\| view === 'create-event'\) return <ProviderEventManagement/);
  assert.match(styles, /@media \(max-width: 640px\)/);
  assert.match(styles, /provider-event-table tbody tr/);
});

test('provider event calendar filters by status and opens the selected event details', () => {
  assert.match(workspaceSource, /aria-label="Filter events by status"/);
  assert.match(workspaceSource, /statusFilter === 'published'/);
  assert.match(workspaceSource, /No events match this status\./);
  assert.match(workspaceSource, /onNavigate\('events', event\.id\)/);
  assert.match(workspaceSource, /api\('\/provider\/events\?status=all&page=1&pageSize=100'\)/);
  assert.match(pageSource, /loadDetail\(\{ id: Number\(initialEventId\) \}\)/);
  assert.match(pageSource, /if \(!createOnOpen\)/);
  assert.match(appSource, /eventId=\$\{encodeURIComponent\(eventId\)\}/);
  assert.match(appSource, /initialEventId=\{new URLSearchParams\(window\.location\.search\)\.get\('eventId'\)\}/);
});

test('provider event interface translations cover archive, attendance, analytics, and validation copy', () => {
  for (const text of [
    'Event Management',
    'Create Event',
    'Edit Event',
    'Delete Event',
    'Publish Event',
    'Unpublish Event',
    'Cancel Event',
    'Save as draft',
    'Event Details',
    'Upcoming Events',
    'Completed Events',
    'Event Attendance',
    'Event Analytics',
    'Enter an event name with at least 2 characters.',
    'Event archived. Its history and records have been retained.',
    'No events match these filters',
  ]) {
    assert.notEqual(translateText(text, 'am'), text, `${text} must have an Amharic translation`);
  }
});
