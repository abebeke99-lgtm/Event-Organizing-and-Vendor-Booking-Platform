import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workspaceSource = await readFile(
  new URL('../src/ProviderEventWorkspace.jsx', import.meta.url),
  'utf8',
);
const organizerRoutesSource = await readFile(
  new URL('../../backend/src/routes/postgresOrganizerPlanning.js', import.meta.url),
  'utf8',
);
const appSource = await readFile(new URL('../../backend/src/app.js', import.meta.url), 'utf8');
const vendorRoutesSource = await readFile(
  new URL('../../backend/src/routes/postgresVendor.js', import.meta.url),
  'utf8',
);
const serviceWorkspaceSource = await readFile(
  new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url),
  'utf8',
);

test('organizer favorites and messages use the registered PostgreSQL platform routes', () => {
  for (const endpoint of [
    "api('/platform/organizer/favorites')",
    "api('/platform/organizer/messages')",
    "api('/platform/organizer/favorites', { method: 'POST'",
    '`/platform/organizer/favorites/${vendor.id}`',
    "api('/platform/organizer/messages', { method: 'POST'",
    '`/platform/organizer/messages/${message.id}/read`',
  ]) assert.ok(workspaceSource.includes(endpoint), `Expected frontend request: ${endpoint}`);

  assert.doesNotMatch(workspaceSource, /\/platform\/(?:favorites|messages)/);
  assert.match(organizerRoutesSource, /router\.get\('\/favorites', requirePermission\('favorites\.manage_own'\)/);
  assert.match(organizerRoutesSource, /router\.post\('\/favorites', requirePermission\('favorites\.manage_own'\)/);
  assert.match(organizerRoutesSource, /router\.delete\('\/favorites\/:vendorId', requirePermission\('favorites\.manage_own'\)/);
  assert.match(organizerRoutesSource, /router\.get\('\/messages', requirePermission\('messages\.view'\)/);
  assert.match(organizerRoutesSource, /router\.post\('\/messages', requirePermission\('messages\.send'\)/);
  assert.match(organizerRoutesSource, /router\.post\('\/messages\/:id\/read', requirePermission\('messages\.view'\)/);
  assert.match(appSource, /app\.use\('\/api\/platform\/organizer',[\s\S]*?createPostgresOrganizerPlanningRouter/);
  assert.match(workspaceSource, /message\.eventTitle \|\| message\.event/);
  assert.match(workspaceSource, /message\.vendorName \|\| message\.vendor/);
});

test('provider service history is backed by an ownership-checked PostgreSQL route', () => {
  assert.ok(serviceWorkspaceSource.includes('`/vendor/services/${serviceHistoryId}/history`'));
  assert.match(vendorRoutesSource, /router\.get\('\/services\/:id\/history', requirePermission\('services\.manage_own'\)/);
  assert.match(vendorRoutesSource, /WHERE id = \$1 AND vendor_id = \$2 LIMIT 1/);
  assert.match(vendorRoutesSource, /WHERE entity_type = 'service' AND entity_id = \$1/);
});
