import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const componentSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderBusinessManagement.jsx', import.meta.url),
  'utf8',
);
const styleSource = await readFile(
  new URL('../src/components/dashboard/provider/ProviderBusinessManagement.css', import.meta.url),
  'utf8',
);
const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('business management renders the reference sections with provider-owned profile APIs', () => {
  for (const endpoint of [
    "apiClient.get('/vendor/profile'",
    "apiClient.get('/vendor/categories'",
    "apiClient.get('/vendor/media'",
    "apiClient.patch('/vendor/profile'",
    "apiClient.get('/vendor/verification'",
    '`/vendor/verification/documents/${document.id}`',
  ]) assert.ok(componentSource.includes(endpoint));

  for (const label of [
    'Business Management',
    'Business Profile',
    'Verification & Documents',
    'Team',
    'Policies',
    'Public Preview',
    'Verification Status',
    'Quick Actions',
    'Business Preview',
    'Save Changes',
  ]) assert.ok(componentSource.includes(label));

  assert.match(appSource, /workspace === 'services' && \['profile', 'verification'\]\.includes\(view\)\s*\?\s*<ProviderBusinessManagement/);
  assert.match(appSource, /!\(workspace === 'services' && \['profile', 'verification', 'account'\]\.includes\(view\)\)/);
});

test('business management includes real document controls and responsive loading and error states', () => {
  assert.match(componentSource, /application\/pdf,image\/jpeg,image\/png/);
  assert.match(componentSource, /file\.size > 5 \* 1024 \* 1024/);
  assert.match(componentSource, /aria-label="Loading business management"/);
  assert.match(componentSource, /role="alert"/);
  assert.match(styleSource, /@media \(max-width: 980px\)/);
  assert.match(styleSource, /@media \(max-width: 620px\)/);
});

test('providers without a profile can create one before profile-dependent requests run', () => {
  assert.match(componentSource, /Object\.prototype\.hasOwnProperty\.call\(body, 'data'\)/);
  assert.match(componentSource, /apiClient\.post\('\/vendor\/profile'/);
  assert.match(componentSource, /if \(!nextProfile\)\s*\{\s*setMedia\(\[\]\);\s*return;/);
  assert.match(componentSource, /Set up your business profile/);
  assert.match(appSource, /if \(!profileResponse\.data\)\s*\{\s*changeView\('profile'\);\s*return;/);
});

test('profile and verification retries refresh only their own data', () => {
  assert.match(componentSource, /profileRetryKey/);
  assert.match(componentSource, /verificationRetryKey/);
  assert.match(componentSource, /\[loadProfile, profileRetryKey\]/);
  assert.match(componentSource, /\[businessTab, verificationRetryKey, verification\]/);
  assert.doesNotMatch(componentSource, /retryKey, setRetryKey/);
});
