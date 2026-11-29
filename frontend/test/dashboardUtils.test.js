import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatUpcomingEventDate,
  getDashboardDateRange,
  parseDashboardDate,
} from '../src/dashboardUtils.js';

test('upcoming event dates accept timestamps and date-only values with a missing-date fallback', () => {
  const timestamp = formatUpcomingEventDate('2026-11-30T05:49:57.319Z');
  assert.ok(timestamp);
  assert.doesNotMatch(timestamp, /Invalid Date/i);
  assert.equal(
    formatUpcomingEventDate('2026-11-30'),
    new Date(2026, 10, 30).toLocaleDateString(),
  );
  assert.equal(formatUpcomingEventDate(null), null);
  assert.equal(formatUpcomingEventDate('not-a-date'), null);
});

test('dashboard dates reject missing and invalid timestamps without changing date-only calendar days', () => {
  assert.equal(parseDashboardDate('2026-11-30T05:49:57.319Z').toISOString(), '2026-11-30T05:49:57.319Z');
  const dateOnly = parseDashboardDate('2026-11-30');
  assert.equal(
    dateOnly.toLocaleDateString(),
    new Date(2026, 10, 30).toLocaleDateString(),
  );
  assert.equal(parseDashboardDate(null), null);
  assert.equal(parseDashboardDate(undefined), null);
  assert.equal(parseDashboardDate(''), null);
  assert.equal(parseDashboardDate('not-a-date'), null);
});

test('dashboard preset ranges use inclusive local calendar days', () => {
  const now = new Date(2026, 9, 30, 13, 0, 0);

  assert.deepEqual(getDashboardDateRange('today', now), {
    startDate: '2026-10-30',
    endDate: '2026-10-30',
  });
  assert.deepEqual(getDashboardDateRange('7d', now), {
    startDate: '2026-10-24',
    endDate: '2026-10-30',
  });
  assert.deepEqual(getDashboardDateRange('30d', now), {
    startDate: '2026-10-01',
    endDate: '2026-10-30',
  });
});

test('dashboard presets handle month and year boundaries and custom dates', () => {
  assert.deepEqual(getDashboardDateRange('7d', new Date(2026, 0, 3)), {
    startDate: '2025-12-28',
    endDate: '2026-01-03',
  });
  assert.deepEqual(getDashboardDateRange('custom', new Date(2026, 9, 30), {
    startDate: '2026-10-04',
    endDate: '2026-10-16',
  }), {
    startDate: '2026-10-04',
    endDate: '2026-10-16',
  });
});

test('dashboard monthly and yearly presets use local calendar boundaries', () => {
  const now = new Date(2026, 10, 18);
  assert.deepEqual(getDashboardDateRange('monthly', now), {
    startDate: '2026-11-01',
    endDate: '2026-11-18',
  });
  assert.deepEqual(getDashboardDateRange('yearly', now), {
    startDate: '2026-01-01',
    endDate: '2026-11-18',
  });
});
