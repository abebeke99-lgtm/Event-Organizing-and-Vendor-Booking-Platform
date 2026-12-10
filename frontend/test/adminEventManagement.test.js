import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pageSource = await readFile(new URL('../src/AdminEventManagement.jsx', import.meta.url), 'utf8');
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const navigationSource = await readFile(new URL('../src/adminNavigation.js', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/adminEventManagement.css', import.meta.url), 'utf8');

test('event management keeps its workflows inside one page with real summary and tab counts', () => {
  for (const label of ['All Events', 'Pending', 'Approved', 'Rejected', 'Featured', 'Categories']) {
    assert.ok(pageSource.includes(`label: '${label}'`));
  }
  assert.match(pageSource, /response\.data\.summary/);
  assert.match(pageSource, /tabCounts/);
  assert.match(pageSource, /Manage, review, approve, and organize platform events\./);
  assert.match(appSource, /id: 'events',[\s\S]*?items: \[\['events', 'nav\.admin\.allEvents'\]\]/);
  assert.match(navigationSource, /'pending-events': 'events\.view'/);
  assert.match(navigationSource, /'approved-events': 'events\.view'/);
  assert.match(navigationSource, /'rejected-events': 'events\.view'/);
});

test('event list filters, pagination, images, categories, and admin actions use existing APIs', () => {
  for (const route of [
    "apiClient.get('/admin/events'",
    "apiClient.post('/admin/events'",
    "apiClient.patch(`/admin/events/${eventId}`",
    "apiClient.patch(`/admin/events/${modal.event.id}/status`",
    "apiClient.post(`/admin/events/${eventId}/media`",
    "apiClient.delete(`/admin/events/${modal.event.id}`",
    "apiClient.get('/admin/categories'",
    "apiClient.post('/admin/categories'",
    "apiClient.patch(`/admin/categories/${category.id}/status`",
  ]) {
    assert.ok(pageSource.includes(route), route);
  }
  assert.match(pageSource, /filters\.eventDate \? \{ eventDate: filters\.eventDate \}/);
  assert.match(pageSource, /featured: true/);
  assert.match(pageSource, /pageSize: pagination\.pageSize/);
  assert.match(pageSource, /image\.size > 5 \* 1024 \* 1024/);
  assert.match(pageSource, /permissions\.approve && statusValue === 'pending_approval'/);
  assert.match(pageSource, /permissions\.delete && event\.can_delete/);
  assert.doesNotMatch(pageSource, /mockEvents|fakeEvents|sampleEvents/);
  assert.match(stylesSource, /@media\(max-width:1000px\)/);
  assert.match(stylesSource, /@media\(max-width:760px\)/);
  assert.match(stylesSource, /@media\(max-width:520px\)/);
  assert.match(stylesSource, /\.admin-event-table-scroll\{width:100%;overflow:auto/);
});

test('admin page modules do not call React hooks at module scope', async () => {
  for (const file of ['AdminEventManagement.jsx', 'AdminBookingManagement.jsx', 'AdminNotifications.jsx']) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /^const\s+\[[^\]]+\]\s*=\s*use[A-Z]\w*\(/m, file);
  }
});
