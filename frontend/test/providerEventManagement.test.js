import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const pageSource = await readFile(new URL('../src/ProviderEventManagement.jsx', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../src/ProviderEventWorkspace.jsx', import.meta.url), 'utf8');
const styles = await readFile(new URL('../src/providerEventManagement.css', import.meta.url), 'utf8');

test('provider event management includes the requested status tabs, filters, table and calendar', () => {
  for (const label of ['Upcoming', 'Ongoing', 'Completed', 'Drafts', 'Cancelled']) assert.ok(pageSource.includes(label));
  for (const label of ['Category', 'Start date filter', 'End date filter', 'Event layout']) assert.ok(pageSource.includes(label));
  for (const label of ['Date / Time', 'Location', 'Capacity', 'Booked', 'Price', 'Actions']) assert.ok(pageSource.includes(label));
  assert.match(pageSource, /EventCalendar events=\{events\}/);
  assert.match(pageSource, /Create your first event/);
  assert.match(pageSource, /Events could not be loaded/);
  assert.match(pageSource, /onClick=\{loadEvents\}/);
});

test('provider event form supports validation, image upload and ordered cover selection', () => {
  assert.match(pageSource, /Basic info', 'Date, time and location', 'Capacity and pricing', 'Images', 'Review and publish/);
  assert.match(pageSource, /A new event must start in the future/);
  assert.match(pageSource, /End date and time must be after the start/);
  assert.match(pageSource, /image\/jpeg,image\/png,image\/webp/);
  assert.match(pageSource, /\/provider\/events\/\$\{savedEvent\.id\}\/media\/order/);
  assert.match(pageSource, /aria-label=\{`Move \$\{image\.name\} up`/);
  assert.match(pageSource, /Save as draft/);
  assert.match(pageSource, /Save & Publish/);
});

test('provider event details expose attendees, revenue, history and cancellation confirmation', () => {
  assert.match(pageSource, /Attendees/);
  assert.match(pageSource, /Paid ticket revenue/);
  assert.match(pageSource, /detail\.history\.map/);
  assert.match(pageSource, /role="dialog"/);
  assert.match(pageSource, /Customers with bookings will be notified/);
  assert.match(pageSource, /refunds are not processed automatically/i);
});

test('provider dashboard routes its events section to the event management page', () => {
  assert.match(workspaceSource, /view === 'events'\) return <ProviderEventManagement/);
  assert.match(styles, /@media \(max-width: 640px\)/);
  assert.match(styles, /provider-event-table tbody tr/);
});
