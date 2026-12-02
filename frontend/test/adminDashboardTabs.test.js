import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const overviewSource = await readFile(
  new URL('../src/AdminDashboardOverview.jsx', import.meta.url),
  'utf8',
);
const verificationSource = await readFile(
  new URL('../src/AdminVendorVerification.jsx', import.meta.url),
  'utf8',
);

test('admin dashboard tabs preserve the existing user-management route and permission check', () => {
  assert.match(appSource, /aria-label="Admin dashboard sections"/);
  assert.match(appSource, /hasAdminPermission\(user, 'users\.view'\)/);
  assert.match(appSource, /slug === 'users' \? <AdminUserManagement/);
});

test('provider approvals in the admin overview retain the verified review workflow', () => {
  assert.match(overviewSource, /hasAdminPermission\(authSessionState\?\.user, 'vendors\.verify'\)/);
  assert.match(overviewSource, /<AdminVendorVerification management=\{false\} dashboard onNavigate=\{onNavigate\}\/>/);
  assert.match(verificationSource, /application\.verification_status === 'pending' \? 'under_review' : 'verified'/);
  assert.match(verificationSource, /textarea rows="4" minLength="5" maxLength="1000" required/);
});
