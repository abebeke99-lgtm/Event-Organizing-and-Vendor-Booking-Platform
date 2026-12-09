import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { getProviderServiceDashboardEndpoints } from '../src/providerServiceDashboardData.js';

const workspaceSource = await readFile(
  new URL('../src/ProviderServiceWorkspace.jsx', import.meta.url),
  'utf8',
);
const appSource = await readFile(
  new URL('../src/App.jsx', import.meta.url),
  'utf8',
);
const customerManagementSource = await readFile(
  new URL('../src/ProviderCustomerManagement.jsx', import.meta.url),
  'utf8',
);
const providerNavigationSource = await readFile(
  new URL('../src/providerNavigation.js', import.meta.url),
  'utf8',
);

test('provider service dashboard loads only the active section data', () => {
  assert.deepEqual(getProviderServiceDashboardEndpoints('overview'), [
    'overview', 'booking-requests', 'services', 'notifications',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('services'), [
    'services', 'categories', 'packages', 'media', 'availability',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('availability'), ['availability', 'bookings']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('messages'), [
    'messages', 'booking-requests', 'bookings',
  ]);
  assert.deepEqual(getProviderServiceDashboardEndpoints('reviews'), ['overview', 'reviews']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('notifications'), ['notifications']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('account'), ['account', 'profile']);
  assert.deepEqual(getProviderServiceDashboardEndpoints('unknown'), []);
});

test('provider account settings load persisted preferences and use authorized account APIs', () => {
  assert.match(workspaceSource, /if \(view === 'account'\) return <section className="vendor-workspace provider-settings">/);
  assert.match(workspaceSource, /api\('\/vendor\/account', \{ method: 'PATCH'/);
  assert.match(workspaceSource, /api\('\/vendor\/account\/password', \{ method: 'POST'/);
  assert.match(workspaceSource, /<AccountEmailChangeForm/);
  assert.match(workspaceSource, /api\('\/vendor\/profile', \{ method: 'PATCH', body: JSON\.stringify\(\{ notificationPreferences:/);
  assert.match(workspaceSource, /api\('\/vendor\/profile', \{ method: 'PATCH', body: JSON\.stringify\(\{ bookingPreferences:/);
  assert.match(workspaceSource, /Account deactivation and deletion are not available in provider settings/);
});

test('provider notifications load from the vendor API and render read and empty states', () => {
  assert.match(appSource, /requestDashboardData\(api, owner, `\/vendor\/\$\{endpoint\}`/);
  assert.match(workspaceSource, /if \(view === 'notifications'\)/);
  assert.match(workspaceSource, /api\('\/vendor\/notifications\/read-all'/);
  assert.match(workspaceSource, /No notifications yet\./);
  assert.match(workspaceSource, /item\.createdAt/);
});

test('provider dashboard tabs open the existing actionable booking requests workflow', () => {
  assert.match(workspaceSource, /aria-label="Provider dashboard sections"/);
  assert.match(workspaceSource, />Booking requests<\/button>/);
  assert.match(workspaceSource, /className="vendor-request-table"/);
  assert.match(workspaceSource, />Approve<\/button>/);
  assert.match(workspaceSource, /onClick=\{\(\) => updateBooking\(booking, 'accepted'\)\}/);
});

test('provider service management supports filtering, grid/table views, service actions, and a setup stepper', () => {
  assert.match(workspaceSource, /<h1>Service Management<\/h1>/);
  assert.match(workspaceSource, /const \[serviceFormOpen, setServiceFormOpen\] = useState\(false\)/);
  assert.match(workspaceSource, /Add your first service/);
  assert.match(workspaceSource, /aria-label="Service view"/);
  assert.match(workspaceSource, /aria-label="Minimum price"/);
  assert.match(workspaceSource, /aria-label="Maximum price"/);
  assert.match(workspaceSource, /aria-label="Availability"/);
  assert.match(workspaceSource, /Customer Requests/);
  assert.match(workspaceSource, /View Details/);
  assert.match(workspaceSource, /Publish Service/);
  assert.match(workspaceSource, /onClick=\{onRefresh\}/);
  assert.match(workspaceSource, /aria-current=\{serviceFormStep === index \? 'step' : undefined\}/);
  assert.match(workspaceSource, /Pending approval/);
  assert.match(workspaceSource, /startNewService\(service\)/);
  assert.match(workspaceSource, /Services with upcoming bookings cannot be deleted/);
  assert.match(workspaceSource, /role="alertdialog"/);
});

test('provider customer management uses the customer directory API and responsive detail view', () => {
  assert.match(providerNavigationSource, /view: 'customers'/);
  assert.match(appSource, /<ProviderCustomerManagement/);
  assert.match(customerManagementSource, /\/vendor\/customers\?/);
  assert.match(customerManagementSource, /\/vendor\/customers\/\$\{selectedId\}\/notes/);
  assert.match(customerManagementSource, /\/vendor\/customers\/\$\{selectedId\}\/payments/);
  assert.match(customerManagementSource, /bookingsPagination/);
  assert.match(customerManagementSource, /payments\.pagination\.totalPages/);
  assert.match(customerManagementSource, /payments\?page=\$\{paymentPage\}&pageSize=10/);
  assert.match(customerManagementSource, /Export CSV/);
  assert.match(customerManagementSource, /className="provider-customer-hero-icon"/);
  assert.match(customerManagementSource, /className="provider-customer-directory-heading"/);
  assert.match(customerManagementSource, /aria-label="Customer directory"/);
  assert.match(customerManagementSource, /Pending Verification/);
  assert.match(customerManagementSource, /Registration: Newest/);
  assert.match(customerManagementSource, /Recent Customer Activity/);
  assert.match(customerManagementSource, /type="date"/);
  assert.match(customerManagementSource, /activeBookings > 0/);
  assert.match(customerManagementSource, /No customers found/);
  assert.match(customerManagementSource, /api\('\/vendor\/profile'/);
  assert.match(customerManagementSource, /profileStatus !== 'ready'/);
  assert.match(customerManagementSource, /Complete your business profile/);
  assert.match(customerManagementSource, /Provider Notes/);
  assert.match(appSource, /canMessage=\{availableProviderItems\.some/);
  assert.match(appSource, /canViewPayments=\{availableProviderItems\.some/);
});

test('direct event calendar and finance routes do not fetch APIs without their view permissions', () => {
  assert.match(appSource, /view === 'calendar' && !canViewProviderEvents/);
  assert.match(appSource, /view === 'payments' && !canViewProviderPayments/);
});
