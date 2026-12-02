const { getMainRoleName } = require('./backend/src/lib/rbac.js');

const testRoles = [
  'Admin', 'Administrator', 'super administrator', 'super admin',
  'Provider', 'provider', 'Organizer', 'organizer', 'Vendor', 'vendor',
  'Customer', 'customer', 'Visitor', 'visitor', 'Guest', 'guest',
  'booking-admin-someid', 'catalog-admin-someid', 'event-admin-someid',
  'integration-admin-someid', 'payment-admin-someid',
  'some-random-role', ''
];

testRoles.forEach(role => {
  const result = getMainRoleName(role);
  console.log(`'${role}' -> '${result}'`);
});
