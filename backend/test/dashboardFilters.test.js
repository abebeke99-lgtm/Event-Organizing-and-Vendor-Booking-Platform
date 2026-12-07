import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCreatedAtDateFilter,
  dashboardDateRangeSchema,
  loadAdminDashboardOverview,
  resolveDashboardDateRange,
} from '../src/lib/dashboardFilters.js';

function dayOffset(offset) {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function responseFor(sql) {
  if (sql.includes('AS events') && sql.includes('AS bookings') && sql.includes('AS users')
    && sql.includes('LEFT JOIN event_totals')) {
    return [
      { period: dayOffset(-2), events: '1', bookings: '0', users: '1', revenue: '25' },
      { period: dayOffset(-1), events: '0', bookings: '3', users: '0', revenue: '0' },
      { period: dayOffset(0), events: '1', bookings: '0', users: '0', revenue: '0' },
    ];
  }
  if (sql.includes('AS events') && sql.includes('AS bookings') && sql.includes('AS users')
    && !sql.includes('AS period')) {
    return [{ events: '1', bookings: '1', users: '1', revenue: '10' }];
  }
  if (sql.includes('AS total') && sql.includes('FROM visible_payments p')
    && sql.includes('UPPER(BTRIM(p.currency)) = $1')) {
    return [{ total: '250.50' }];
  }
  if (sql.includes('SELECT id, type, title, status, created_at') && sql.includes('activity')) {
    return [{ id: '18', type: 'booking', title: 'New booking: Gala', status: 'accepted', created_at: new Date().toISOString() }];
  }
  if (sql.includes('AS administrators')) {
    return [{ total: '4', administrators: '1', customers: '1', providers: '2' }];
  }
  if (sql.includes('AS published')) return [{ total: '3', published: '2', upcoming: '1' }];
  if (sql.includes('AS pending_authorized')) return [{ total: '4', successful: '2', pending_authorized: '1' }];
  if (sql.includes('FROM visible_vendor_profiles') && sql.includes('AS pending')) {
    return [{ total: '2', verified: '1', pending: '1' }];
  }
  if (sql.includes('FROM visible_services')) return [{ total: '2', pending: '0' }];
  if (sql.includes('AS period') && sql.includes('FROM visible_payments')) {
    return [
      { period: dayOffset(-2), currency: 'ETB', total: '125.25' },
      { period: dayOffset(-2), currency: 'NAN', total: '900' },
    ];
  }
  if (sql.includes('GROUP BY UPPER(BTRIM(p.currency))')) {
    return [
      { currency: 'ETB', total: '250.50' },
      { currency: 'NAN', total: '900' },
    ];
  }
  if (sql.includes('AS period') && sql.includes('FROM visible_users')) {
    return [{ period: dayOffset(-2), total: '2' }];
  }
  if (sql.includes('AS period') && sql.includes('FROM visible_bookings')) {
    return [{ period: dayOffset(-1), total: '3' }];
  }
  if (sql.includes('AS pending') && sql.includes('FROM visible_bookings')) {
    return [{ total: '6', pending: '2', confirmed: '1', completed: '2', cancelled: '1' }];
  }
  if (sql.includes('FROM refund_requests')) return [{ total: '1' }];
  if (sql.includes('AS payment_status')) return [];
  if (sql.includes('WHERE start_date >= CURRENT_DATE')) return [];
  throw new Error(`Unexpected dashboard query: ${sql}`);
}

test('dashboard date ranges validate presets and custom dates', () => {
  assert.equal(dashboardDateRangeSchema.safeParse({}).success, true);
  for (const range of ['today', '7days', '30days', '90days', 'monthly', 'year', 'yearly']) {
    assert.equal(dashboardDateRangeSchema.safeParse({ range }).success, true);
  }
  assert.equal(dashboardDateRangeSchema.safeParse({
    range: 'custom',
    from: dayOffset(-3),
    to: dayOffset(0),
  }).success, true);
  assert.equal(dashboardDateRangeSchema.safeParse({
    range: 'custom',
    from: dayOffset(-1),
  }).success, false);
  assert.equal(dashboardDateRangeSchema.safeParse({
    range: 'custom',
    from: dayOffset(0),
    to: dayOffset(-1),
  }).success, false);
  assert.equal(dashboardDateRangeSchema.safeParse({
    range: '30days',
    from: dayOffset(-3),
    to: dayOffset(0),
  }).success, false);
  assert.equal(dashboardDateRangeSchema.safeParse({
    range: 'custom',
    from: dayOffset(-366),
    to: dayOffset(0),
  }).success, false);
  assert.equal(dashboardDateRangeSchema.safeParse({ range: 'all-time' }).success, false);
});

test('dashboard presets calculate inclusive dates and chart granularity server-side', () => {
  const now = new Date('2026-10-30T12:00:00.000Z');
  assert.deepEqual(resolveDashboardDateRange({ range: 'today' }, now), {
    range: 'today', from: '2026-10-30', to: '2026-10-30', granularity: 'daily',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: '7days' }, now), {
    range: '7days', from: '2026-10-24', to: '2026-10-30', granularity: 'daily',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: '30days' }, now), {
    range: '30days', from: '2026-10-01', to: '2026-10-30', granularity: 'daily',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: '90days' }, now), {
    range: '90days', from: '2026-08-02', to: '2026-10-30', granularity: 'daily',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: 'monthly' }, now), {
    range: 'monthly', from: '2026-10-01', to: '2026-10-30', granularity: 'daily',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: 'yearly' }, now), {
    range: 'yearly', from: '2026-01-01', to: '2026-10-30', granularity: 'monthly',
  });
  assert.deepEqual(resolveDashboardDateRange({ range: 'year' }, now), {
    range: 'year', from: '2026-01-01', to: '2026-10-30', granularity: 'monthly',
  });
});

test('dashboard date filters use PostgreSQL positional parameters and inclusive end dates', () => {
  const period = { from: '2026-10-01', to: '2026-10-30' };
  assert.deepEqual(buildCreatedAtDateFilter(period, 'p.created_at'), {
    sql: " p.created_at >= $1::date AND p.created_at < ($2::date + INTERVAL '1 day')",
    values: [period.from, period.to],
  });
});

test('overview runs PostgreSQL queries in parallel and returns zero-filled numeric series', async () => {
  const from = dayOffset(-2);
  const to = dayOffset(0);
  const period = resolveDashboardDateRange({ range: 'custom', from, to });
  let activeQueries = 0;
  let maximumConcurrentQueries = 0;
  const queries = [];
  const database = {
    async query(sql, values) {
      queries.push({ sql, values });
      activeQueries += 1;
      maximumConcurrentQueries = Math.max(maximumConcurrentQueries, activeQueries);
      await Promise.resolve();
      activeQueries -= 1;
      if (sql.includes('FROM system_settings')) return { rows: [] };
      if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      return { rows: responseFor(sql) };
    },
  };

  const result = await loadAdminDashboardOverview(database, period);

  const dashboardQueries = queries.filter(({ sql }) => sql.includes('WITH test_users AS'));
  assert.equal(dashboardQueries.length, 17);
  assert.equal(maximumConcurrentQueries, 17);
  for (const { sql } of dashboardQueries) {
    assert.match(sql, /WITH test_users AS/);
    assert.doesNotMatch(sql, /\?|DATE_FORMAT|DATE_ADD|execute\(/i);
  }
  const analyticsQuery = dashboardQueries.find(({ sql }) => sql.includes('LEFT JOIN event_totals'));
  assert.deepEqual(analyticsQuery.values, [from, to, 'Africa/Addis_Ababa', 'ETB']);
  assert.match(analyticsQuery.sql, /generate_series/);
  assert.match(analyticsQuery.sql, /AT TIME ZONE \$3/);
  const recentActivityQuery = dashboardQueries.find(({ sql }) => sql.includes("'provider_registration'"));
  assert.deepEqual(recentActivityQuery.values, []);
  assert.match(recentActivityQuery.sql, /Admin action by ' \|\| COALESCE\(actor\.full_name/);
  assert.equal((recentActivityQuery.sql.match(/'event'::text/g) || []).length, 1);
  assert.equal((recentActivityQuery.sql.match(/'service'::text/g) || []).length, 1);
  assert.match(recentActivityQuery.sql, /visible_vendor_profiles/);
  assert.match(queries.find(({ sql }) => sql.includes('AS administrators')).sql, /u\.deleted_at IS NULL/);
  const allUsersQuery = dashboardQueries.find(({ sql }) => sql.includes('AS administrators'));
  assert.deepEqual(allUsersQuery.values, []);
  const revenueQuery = dashboardQueries.find(({ sql }) => sql.includes('GROUP BY UPPER(BTRIM(p.currency))'));
  assert.match(revenueQuery.sql, /status IN \('paid', 'partially_refunded'\)/);
  assert.match(revenueQuery.sql, /'ETB', 'EUR', 'USD'/);
  assert.match(revenueQuery.sql, /rr\.status = 'succeeded'/);
  assert.deepEqual(result.period, { from, to });
  assert.deepEqual(result.users, {
    total: 4, administrators: 1, customers: 1, providers: 2,
  });
  assert.deepEqual(result.vendors, { total: 2, verified: 1, pending: 1 });
  assert.deepEqual(result.events, { total: 3, published: 2, pending: 0, upcoming: 1 });
  assert.deepEqual(result.bookings, {
    total: 6, pending: 2, confirmed: 1, completed: 2, cancelled: 1,
  });
  assert.deepEqual(result.payments, {
    total: 4, successful: 2, pendingAuthorized: 1, refundRequests: 1,
  });
  assert.deepEqual(result.revenue, [{ currency: 'ETB', total: 250.5 }]);
  assert.deepEqual(result.kpis.events, {
    value: 3,
    previousValue: 1,
    periodValue: 2,
    previousPeriodValue: 1,
    changePercent: 100,
    sparkline: [1, 0, 1],
  });
  assert.deepEqual(result.kpis.bookings, {
    value: 6,
    previousValue: 1,
    periodValue: 3,
    previousPeriodValue: 1,
    changePercent: 200,
    sparkline: [0, 3, 0],
  });
  assert.equal(result.kpis.users.value, 4);
  assert.equal(result.kpis.revenue.value, 250.5);
  assert.equal(result.kpis.revenue.changePercent, 150);
  assert.deepEqual(result.analytics.series, [
    { period: from, events: 1, bookings: 0, users: 1, revenue: 25 },
    { period: dayOffset(-1), events: 0, bookings: 3, users: 0, revenue: 0 },
    { period: to, events: 1, bookings: 0, users: 0, revenue: 0 },
  ]);
  assert.equal(result.meta.currency, 'ETB');
  assert.equal(result.meta.timezone, 'Africa/Addis_Ababa');
  assert.equal(result.promo.platformName, 'EventHub');
  assert.equal(result.charts.revenue.some((row) => row.currency === 'NAN'), false);
  assert.deepEqual(result.charts.registrations, [
    { period: from, total: 2 }, { period: dayOffset(-1), total: 0 }, { period: to, total: 0 },
  ]);
  assert.deepEqual(result.charts.bookings, [
    { period: from, total: 0 }, { period: dayOffset(-1), total: 3 }, { period: to, total: 0 },
  ]);
  assert.deepEqual(result.charts.revenue, [
    { period: from, currency: 'ETB', total: 125.25 },
    { period: dayOffset(-1), currency: 'ETB', total: 0 },
    { period: to, currency: 'ETB', total: 0 },
  ]);
  assert.deepEqual(result.recentActivity, [{
    id: '18',
    type: 'booking',
    title: 'New booking: Gala',
    status: 'accepted',
    created_at: result.recentActivity[0].created_at,
  }]);
  assert.equal(result.systemStatus.overall, 'degraded');
  assert.equal(result.systemStatus.backend.status, 'connected');
  assert.equal(result.systemStatus.database.status, 'connected');
  assert.equal(result.systemStatus.frontend.status, 'unknown');
});

test('overview never reports more verified providers than provider accounts', async () => {
  const result = await loadAdminDashboardOverview({
    async query(sql) {
      if (sql.includes('FROM visible_vendor_profiles') && sql.includes('AS pending')) {
        return { rows: [{ total: 8, verified: 9, pending: 7 }] };
      }
      if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      if (sql.includes('FROM system_settings')) return { rows: [] };
      return { rows: responseFor(sql) };
    },
  }, resolveDashboardDateRange({ range: 'today' }));

  assert.equal(result.users.providers, 2);
  assert.equal(result.vendors.verified, 2);
  assert.equal(result.vendors.pending, 2);
});

test('overview omits payment aggregates and transaction activity without financial permission', async () => {
  const queries = [];
  const result = await loadAdminDashboardOverview({
    async query(sql, values) {
      queries.push(sql);
      if (sql.includes('FROM system_settings')) return { rows: [] };
      if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
      return { rows: responseFor(sql) };
    },
  }, resolveDashboardDateRange({ range: 'today' }), { includeFinancials: false });

  assert.equal(Object.hasOwn(result, 'payments'), false);
  assert.equal(Object.hasOwn(result, 'revenue'), false);
  assert.equal(Object.hasOwn(result.charts, 'revenue'), false);
  assert.equal(queries.some((sql) => /FROM (?:payments|refund_requests)/i.test(sql)), false);
  assert.doesNotMatch(queries.find((sql) => sql.includes('activity')), /FROM payments/i);
});

test('overview preserves PostgreSQL errors for the route handler', async () => {
  const failure = Object.assign(new Error('database unavailable'), { code: 'ECONNREFUSED' });
  await assert.rejects(loadAdminDashboardOverview({
    async query() {
      throw failure;
    },
  }, resolveDashboardDateRange({ range: 'today' })), failure);
});
