import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentSource = await readFile(
  new URL('../src/CustomerEventsWorkspace.jsx', import.meta.url),
  'utf8',
);
const workspaceSource = await readFile(
  new URL('../src/CustomerWorkspace.jsx', import.meta.url),
  'utf8',
);

test('My Events page includes status tabs, counts, layout toggle, and event actions', () => {
  assert.match(componentSource, /className="customer-events-hero"/);
  assert.match(componentSource, /Manage your events and track their progress\./);
  assert.match(componentSource, /Upcoming/);
  assert.match(componentSource, /Past/);
  assert.match(componentSource, /Drafts/);
  assert.match(componentSource, /Cancelled/);
  assert.match(componentSource, /counts\[key\]/);
  assert.match(componentSource, /Card view/);
  assert.match(componentSource, /Table view/);
  assert.match(componentSource, />Grid<\/span>/);
  assert.match(componentSource, />Table<\/span>/);
  assert.match(componentSource, /customer-event-favorite/);
  assert.match(componentSource, /Duplicate/);
  assert.match(componentSource, />\s*View<\/button>/);
  assert.match(componentSource, />\s*Edit<\/button>/);
});

test('My Events form has five validated steps and uses the customer event API', () => {
  assert.match(componentSource, /Basic info', 'Date & location', 'Guests & budget', 'Services needed', 'Review/);
  assert.match(componentSource, /validateStep/);
  assert.match(componentSource, /method: editingEvent \? 'PUT' : 'POST'/);
  assert.match(componentSource, /\/customer\/events\/\$\{cancelEvent\.id\}\/cancel/);
  assert.match(componentSource, /role="dialog"/);
  assert.match(componentSource, /Please enter a cancellation reason of at least 5 characters/);
  assert.doesNotMatch(componentSource, /window\.confirm/);
});

test('My Events page provides retry, loading, empty, and specific error states', () => {
  assert.match(componentSource, /EventSkeletons/);
  assert.match(componentSource, /Your events could not be loaded\./);
  assert.match(componentSource, /onClick=\{loadEvents\}/);
  assert.match(componentSource, /Create your first event/);
  assert.match(componentSource, /Your event could not be saved\./);
  assert.match(workspaceSource, /<CustomerEventsWorkspace api=\{api\} onRefresh=\{onRefresh\}\/>/);
});
