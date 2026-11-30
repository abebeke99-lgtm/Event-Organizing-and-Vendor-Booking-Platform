import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DASHBOARD_RBAC_TEST_IDS,
  DASHBOARD_TEST_IDS,
} from '../src/dashboardTestingPlan.js';

test('three-dashboard test manifest matches the accepted test inventory', () => {
  assert.equal(DASHBOARD_TEST_IDS.Admin.length, 11);
  assert.equal(DASHBOARD_TEST_IDS.Customer.length, 13);
  assert.equal(DASHBOARD_TEST_IDS.Provider.length, 18);
  assert.equal(DASHBOARD_RBAC_TEST_IDS.length, 12);
});

test('test IDs are unique and correctly scoped', () => {
  assert.equal(new Set(DASHBOARD_TEST_IDS.Admin).size, 11);
  assert.equal(new Set(DASHBOARD_TEST_IDS.Customer).size, 13);
  assert.equal(new Set(DASHBOARD_TEST_IDS.Provider).size, 18);
  assert.equal(new Set(DASHBOARD_RBAC_TEST_IDS).size, 12);
});
