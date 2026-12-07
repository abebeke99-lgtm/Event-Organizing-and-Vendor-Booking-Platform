import { z } from 'zod';
import { mergeSystemSettings } from './systemSettings.js';

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}, 'Enter a valid calendar date.');
const supportedCurrencyCodes = ['ETB', 'EUR', 'USD'];

export const dashboardDateRangeSchema = z.object({
  range: z.enum(['today', '7days', '30days', '90days', 'monthly', 'year', 'yearly', 'custom']).default('30days'),
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  refresh: z.enum(['0', '1']).optional(),
}).strict().superRefine(({ range, from, to }, context) => {
  if (range === 'custom') {
    if (!from) context.addIssue({ code: z.ZodIssueCode.custom, path: ['from'], message: 'A start date is required.' });
    if (!to) context.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'An end date is required.' });
    if (from && to && from > to) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'The end date must be on or after the start date.' });
    }
    if (from && to) {
      const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / millisecondsPerDay + 1;
      if (days > 366) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'The selected range cannot exceed 366 days.' });
      }
    }
    const today = new Date().toISOString().slice(0, 10);
    if (from && from > today) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['from'], message: 'Dates cannot be in the future.' });
    }
    if (to && to > today) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'Dates cannot be in the future.' });
    }
  } else if (from || to) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['range'], message: 'Use from and to only with the custom range.' });
  }
});

const millisecondsPerDay = 24 * 60 * 60 * 1000;
function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function resolveDashboardDateRange({ range, from, to }, now = new Date()) {
  const today = new Date(`${isoDate(now)}T00:00:00.000Z`);
  let start;
  let end = today;
  if (range === 'custom') {
    start = new Date(`${from}T00:00:00.000Z`);
    end = new Date(`${to}T00:00:00.000Z`);
  } else if (range === 'monthly') {
    start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  } else if (range === 'yearly' || range === 'year') {
    start = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
  } else {
    const days = range === 'today' ? 1 : range === '7days' ? 7 : range === '90days' ? 90 : 30;
    start = new Date(today.getTime() - (days - 1) * millisecondsPerDay);
  }

  const dayCount = Math.floor((end.getTime() - start.getTime()) / millisecondsPerDay) + 1;
  return {
    range,
    from: isoDate(start),
    to: isoDate(end),
    granularity: range === 'year' || range === 'yearly' || dayCount > 90 ? 'monthly' : 'daily',
  };
}

export function buildCreatedAtDateFilter({ from, to }, column = 'created_at', startIndex = 1, timeZoneIndex = null) {
  if (timeZoneIndex !== null) {
    return {
      sql: ` ${column} >= ($${startIndex}::date::timestamp AT TIME ZONE $${timeZoneIndex}) AND ${column} < (($${startIndex + 1}::date + INTERVAL '1 day')::timestamp AT TIME ZONE $${timeZoneIndex})`,
      values: [],
    };
  }
  return {
    sql: ` ${column} >= $${startIndex}::date AND ${column} < ($${startIndex + 1}::date + INTERVAL '1 day')`,
    values: [from, to],
  };
}

function periodKeys({ from, to, granularity }) {
  const cursor = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  if (granularity === 'monthly') cursor.setUTCDate(1);
  const periods = [];
  while (cursor <= end) {
    periods.push(granularity === 'monthly'
      ? cursor.toISOString().slice(0, 7)
      : isoDate(cursor));
    if (granularity === 'monthly') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return periods;
}

const DASHBOARD_RECORD_CTES = `
WITH test_users AS (
  SELECT id
  FROM users
  WHERE COALESCE(email, '') ~* '[.]test$'
     OR password_hash IN (
       'integration-only-not-a-password',
       'integration-only-not-a-login-hash',
       'synthetic-not-a-login-hash'
     )
     OR COALESCE(full_name, '') ~* '^(fixture|eventhub benchmark|benchmark (admin|provider|customer)|integration (admin|provider|customer|vendor)|catalog integration vendor|test (user|provider|customer)|demo (user|provider|customer))([[:space:][:punct:]]|$)'
),
test_vendor_profiles AS (
  SELECT vp.id
  FROM vendor_profiles vp
  WHERE EXISTS (SELECT 1 FROM test_users tu WHERE tu.id = vp.user_id)
     OR LOWER(vp.business_name) ~* '^(eventhub benchmark provider|integration vendor|catalog integration vendor|fixture|benchmark|test services|neon booking|demo vendor)([[:space:][:punct:]]|$)'
),
test_events AS (
  SELECT e.id
  FROM events e
  WHERE EXISTS (SELECT 1 FROM test_users tu WHERE tu.id = e.organizer_id)
     OR LOWER(e.title) ~* '^(fixture|test event|benchmark event|eventhub benchmark event|integration event|neon booking event|demo event)([[:space:][:punct:]]|$)'
),
test_services AS (
  SELECT s.id
  FROM services s
  WHERE EXISTS (SELECT 1 FROM test_vendor_profiles tvp WHERE tvp.id = s.vendor_id)
     OR LOWER(s.title) ~* '^(fixture|test service|benchmark service|integration service|neon booking service|demo service)([[:space:][:punct:]]|$)'
),
test_bookings AS (
  SELECT b.id
  FROM bookings b
  WHERE EXISTS (SELECT 1 FROM test_vendor_profiles tvp WHERE tvp.id = b.vendor_id)
     OR EXISTS (SELECT 1 FROM test_events te WHERE te.id = b.event_id)
     OR EXISTS (SELECT 1 FROM test_services ts WHERE ts.id = b.service_id)
     OR LOWER(b.service_description) ~* '^(fixture|test service|benchmark|integration|neon booking|demo)([[:space:][:punct:]]|$)'
),
visible_users AS (
  SELECT u.*
  FROM users u
  WHERE u.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM test_users tu WHERE tu.id = u.id)
),
visible_vendor_profiles AS (
  SELECT vp.*
  FROM vendor_profiles vp
  JOIN visible_users u ON u.id = vp.user_id
  WHERE NOT EXISTS (SELECT 1 FROM test_vendor_profiles tvp WHERE tvp.id = vp.id)
),
visible_events AS (
  SELECT e.*
  FROM events e
  JOIN visible_users u ON u.id = e.organizer_id
  WHERE NOT EXISTS (SELECT 1 FROM test_events te WHERE te.id = e.id)
),
visible_services AS (
  SELECT s.*
  FROM services s
  JOIN visible_vendor_profiles vp ON vp.id = s.vendor_id
  WHERE NOT EXISTS (SELECT 1 FROM test_services ts WHERE ts.id = s.id)
),
visible_bookings AS (
  SELECT b.*
  FROM bookings b
  JOIN visible_events e ON e.id = b.event_id
  JOIN visible_vendor_profiles vp ON vp.id = b.vendor_id
  WHERE NOT EXISTS (SELECT 1 FROM test_bookings tb WHERE tb.id = b.id)
)
`;

const DASHBOARD_FINANCIAL_CTES = `,
test_payments AS (
  SELECT p.id
  FROM payments p
  WHERE EXISTS (SELECT 1 FROM test_bookings tb WHERE tb.id = p.booking_id)
     OR COALESCE(p.provider, '') ~* '^(test|demo|integration|benchmark)([-_:]|$)'
     OR COALESCE(p.provider_reference, '') ~* '^(test|demo|integration|benchmark)([-_:]|$)'
     OR COALESCE(p.idempotency_key, '') ~* '^(test|demo|integration|benchmark)([-_:]|$)'
),
visible_payments AS (
  SELECT p.*
  FROM payments p
  JOIN visible_bookings b ON b.id = p.booking_id
  WHERE NOT EXISTS (SELECT 1 FROM test_payments tp WHERE tp.id = p.id)
)
`;

async function queryRows(database, sql, values, { includeFinancials = true } = {}) {
  const financialCtes = includeFinancials ? DASHBOARD_FINANCIAL_CTES : '';
  const result = await database.query(`${DASHBOARD_RECORD_CTES}${financialCtes}\n${sql}`, values);
  if (!Array.isArray(result?.rows)) throw new TypeError('PostgreSQL dashboard query returned an invalid result.');
  return result.rows;
}

function numberValue(value) {
  const numericValue = Number(value ?? 0);
  if (!Number.isFinite(numericValue)) throw new TypeError('PostgreSQL dashboard query returned a non-numeric value.');
  return numericValue;
}

function normalizeActivity(rows) {
  return rows.map((row) => ({
    id: String(row.id),
    type: row.type,
    title: row.title,
    status: row.status,
    created_at: row.created_at,
  }));
}

function refundAdjustedAmountSql(paymentAlias) {
  return `GREATEST(
    ${paymentAlias}.amount - COALESCE((
      SELECT SUM(rr.amount)
      FROM refund_requests rr
      WHERE rr.payment_id = ${paymentAlias}.id
        AND rr.status = 'succeeded'
        AND UPPER(BTRIM(rr.currency)) = UPPER(BTRIM(${paymentAlias}.currency))
        AND rr.amount <> 'NaN'::numeric
    ), 0),
    0
  )`;
}

function revenueCurrencyFilter(paymentAlias) {
  return `UPPER(BTRIM(${paymentAlias}.currency)) IN ('ETB', 'EUR', 'USD')`;
}

function percentChange(current, previous) {
  if (previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(2));
}

function sumValues(rows, key) {
  return rows.reduce((total, row) => total + numberValue(row[key]), 0);
}

function previousPeriodFor(period) {
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  const start = Date.parse(`${period.from}T00:00:00.000Z`);
  const end = Date.parse(`${period.to}T00:00:00.000Z`);
  const length = Math.floor((end - start) / millisecondsPerDay) + 1;
  const previousEnd = new Date(start - millisecondsPerDay);
  const previousStart = new Date(start - length * millisecondsPerDay);
  return { from: isoDate(previousStart), to: isoDate(previousEnd) };
}

export async function loadAdminDashboardOverview(database, period, {
  includeFinancials = true,
  frontendLastCheck = null,
  applicationVersion = process.env.APP_VERSION || process.env.npm_package_version || null,
  environment = process.env.NODE_ENV || 'development',
} = {}) {
  if (typeof database?.query !== 'function') {
    throw new TypeError('PostgreSQL dashboard queries require Pool or Client query access.');
  }

  const healthCheck = (async () => {
    const startedAt = Date.now();
    try {
      const result = await database.query('SELECT 1');
      return { result, latencyMs: Math.max(0, Date.now() - startedAt) };
    } catch (error) {
      void error;
      return { result: null, latencyMs: Math.max(0, Date.now() - startedAt) };
    }
  })();
  const [settingsResult, healthResult] = await Promise.all([
    database.query(
      `SELECT setting_key, setting_value
       FROM system_settings
       WHERE setting_key = ANY($1::text[])`,
      [[
        'platform_name',
        'platform_description',
        'branding_logo_url',
        'platform_currency',
        'report_timezone',
        'dashboard_promo_image_url',
        'dashboard_promo_title',
        'dashboard_promo_description',
        'dashboard_promo_button_label',
        'dashboard_promo_button_url',
      ]],
    ),
    healthCheck,
  ]);
  if (!Array.isArray(settingsResult?.rows)) {
    throw new TypeError('PostgreSQL dashboard settings query returned an invalid result.');
  }
  const settings = mergeSystemSettings(settingsResult.rows);
  const databaseCheckedAt = new Date().toISOString();
  const databaseLatencyMs = healthResult.latencyMs;
  const query = (sql, values) => queryRows(database, sql, values, { includeFinancials });
  const previousPeriod = previousPeriodFor(period);
  const bucketExpression = period.granularity === 'monthly'
    ? "date_trunc('month', created_at AT TIME ZONE $3)::date"
    : "(created_at AT TIME ZONE $3)::date";
  const periodStartExpression = period.granularity === 'monthly'
    ? "date_trunc('month', $1::date)::date"
    : '$1::date';
  const periodEndExpression = period.granularity === 'monthly'
    ? "date_trunc('month', $2::date)::date"
    : '$2::date';
  const [users, vendors, events, bookings, payments, refunds, services, revenue, registrations,
    bookingSeries, revenueSeries, recentActivity, recentBookings, upcomingEvents,
    analytics, previousTotals, platformRevenue] = await Promise.all([
    query(
      `SELECT COUNT(DISTINCT u.id)::int AS total,
              COUNT(DISTINCT u.id) FILTER (
                WHERE r.is_admin = TRUE
                  OR LOWER(r.name) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin')
              )::int AS administrators,
              COUNT(DISTINCT u.id) FILTER (
                WHERE LOWER(r.name) IN ('customer', 'visitor', 'guest')
              )::int AS customers,
              COUNT(DISTINCT u.id) FILTER (
                WHERE LOWER(r.name) IN (
                  'provider', 'organizer', 'event organizer', 'event_organizer',
                  'event-organizer', 'vendor'
                )
              )::int AS providers
       FROM visible_users u
       LEFT JOIN user_roles ur ON ur.user_id = u.id
       LEFT JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE`,
      []),
    query(
      `SELECT COUNT(DISTINCT user_id)::int AS total,
              COUNT(DISTINCT user_id) FILTER (WHERE verification_status = 'verified')::int AS verified,
              COUNT(DISTINCT user_id) FILTER (WHERE verification_status = 'pending')::int AS pending
       FROM visible_vendor_profiles`,
      []),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('active', 'published', 'upcoming', 'open'))::int AS published,
              COUNT(*) FILTER (WHERE status = 'pending_approval')::int AS pending,
              COUNT(*) FILTER (
                WHERE start_date >= CURRENT_DATE AND status IN ('active', 'published', 'upcoming', 'open')
              )::int AS upcoming
       FROM visible_events`,
      []),
    query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('requested', 'quoted', 'under_review'))::int AS pending,
              COUNT(*) FILTER (WHERE status IN ('accepted', 'confirmed'))::int AS confirmed,
              COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
              COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
       FROM visible_bookings`,
      []),
    includeFinancials ? queryRows(database,
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status IN ('paid', 'partially_refunded'))::int AS successful,
              COUNT(*) FILTER (WHERE status IN ('pending', 'authorized'))::int AS pending_authorized
       FROM visible_payments`,
      []) : Promise.resolve([]),
    includeFinancials ? queryRows(database,
      `SELECT COUNT(*)::int AS total
       FROM refund_requests rr
       JOIN visible_payments p ON p.id = rr.payment_id`,
      []) : Promise.resolve([]),
    query(
      `SELECT COUNT(*) FILTER (WHERE status IN ('active', 'draft'))::int AS total,
              COUNT(*) FILTER (WHERE status IN ('pending', 'pending_approval'))::int AS pending
       FROM visible_services`,
      []),
    includeFinancials ? queryRows(database,
      `SELECT UPPER(BTRIM(p.currency)) AS currency,
              COALESCE(SUM(${refundAdjustedAmountSql('p')}), 0)::text AS total
       FROM visible_payments p
       WHERE p.status IN ('paid', 'partially_refunded')
         AND p.amount <> 'NaN'::numeric
         AND ${revenueCurrencyFilter('p')}
       GROUP BY UPPER(BTRIM(p.currency))
       ORDER BY currency`,
      []) : Promise.resolve([]),
    query(
      `SELECT TO_CHAR(${period.granularity === 'monthly'
        ? "date_trunc('month', created_at AT TIME ZONE $3)"
        : '(created_at AT TIME ZONE $3)::date'}, '${period.granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD'}') AS period,
              COUNT(*)::int AS total
       FROM visible_users
       WHERE ${buildCreatedAtDateFilter(period, 'created_at', 1, 3).sql}
       GROUP BY period
       ORDER BY period`,
      [period.from, period.to, settings.report_timezone]),
    query(
      `SELECT TO_CHAR(${period.granularity === 'monthly'
        ? "date_trunc('month', created_at AT TIME ZONE $3)"
        : '(created_at AT TIME ZONE $3)::date'}, '${period.granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD'}') AS period,
              COUNT(*)::int AS total
       FROM visible_bookings
       WHERE ${buildCreatedAtDateFilter(period, 'created_at', 1, 3).sql}
       GROUP BY period
       ORDER BY period`,
      [period.from, period.to, settings.report_timezone]),
    includeFinancials ? queryRows(database,
      `SELECT TO_CHAR(${period.granularity === 'monthly' ? "date_trunc('month', p.created_at)" : 'p.created_at::date'}, '${period.granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD'}') AS period,
              UPPER(BTRIM(p.currency)) AS currency,
              COALESCE(SUM(${refundAdjustedAmountSql('p')}), 0)::text AS total
       FROM visible_payments p
       WHERE ${buildCreatedAtDateFilter(period, 'p.created_at').sql}
         AND p.status IN ('paid', 'partially_refunded')
         AND p.amount <> 'NaN'::numeric
         AND ${revenueCurrencyFilter('p')}
       GROUP BY period, UPPER(BTRIM(p.currency))
       ORDER BY period, currency`,
      [period.from, period.to]) : Promise.resolve([]),
    query(
      `SELECT id, type, title, status, created_at
       FROM (
         SELECT u.id::text AS id, 'customer_registration'::text AS type,
                'New customer: ' || COALESCE(u.full_name, 'Customer') AS title, u.status, u.created_at
         FROM visible_users u
         WHERE EXISTS (
             SELECT 1 FROM user_roles ur
             JOIN roles r ON r.id = ur.role_id AND r.is_active = TRUE
             WHERE ur.user_id = u.id AND LOWER(r.name) IN ('customer', 'visitor', 'guest')
           )
           AND NOT EXISTS (SELECT 1 FROM visible_vendor_profiles vp WHERE vp.user_id = u.id)
         UNION ALL
         SELECT vp.id::text AS id, 'provider_registration'::text AS type,
                'New provider: ' || vp.business_name AS title, vp.verification_status AS status, vp.created_at
         FROM visible_vendor_profiles vp
         UNION ALL
         SELECT vh.id::text AS id, 'provider_verification'::text AS type,
                'Provider verification updated: ' || vp.business_name AS title,
                vh.to_status AS status, vh.created_at
         FROM vendor_verification_history vh
         JOIN visible_vendor_profiles vp ON vp.id = vh.vendor_id
         UNION ALL
         SELECT e.id::text AS id, 'event'::text AS type,
                'New event: ' || e.title AS title, e.status, e.created_at
         FROM visible_events e
         UNION ALL
         SELECT s.id::text AS id, 'service'::text AS type,
                'New service: ' || s.title AS title, s.status, s.created_at
         FROM visible_services s
         UNION ALL
         SELECT b.id::text AS id, 'booking'::text AS type,
                'New booking: ' || e.title || ' for ' || COALESCE(u.full_name, 'Customer') AS title,
                b.status, b.created_at
         FROM visible_bookings b
         JOIN visible_events e ON e.id = b.event_id
         JOIN visible_users u ON u.id = e.organizer_id
         ${includeFinancials ? `UNION ALL
         SELECT p.id::text AS id, 'payment'::text AS type,
                'Successful payment: ' || UPPER(BTRIM(p.currency)) || ' ' || p.amount::text AS title,
                p.status, p.created_at
         FROM visible_payments p
         WHERE p.status IN ('paid', 'partially_refunded')
           AND p.amount <> 'NaN'::numeric
           AND ${revenueCurrencyFilter('p')}
           AND p.amount > COALESCE((
             SELECT SUM(rr.amount)
             FROM refund_requests rr
             WHERE rr.payment_id = p.id AND rr.status = 'succeeded'
               AND UPPER(BTRIM(rr.currency)) = UPPER(BTRIM(p.currency))
               AND rr.amount <> 'NaN'::numeric
           ), 0)
         UNION ALL
         SELECT al.id::text AS id, 'admin_action'::text AS type,
                'Admin action by ' || COALESCE(actor.full_name, 'Administrator') || ': '
                  || INITCAP(REPLACE(al.action, '_', ' ')) AS title,
                'completed'::text AS status, al.created_at
         FROM audit_logs al
         JOIN visible_users actor ON actor.id = al.actor_id
         WHERE al.action ~* '(approval|verification|suspend|delete|refund|payment|reject|publish|role|settings)'
           AND NOT (
             (LOWER(al.entity_type) = 'user' AND EXISTS (SELECT 1 FROM test_users tu WHERE tu.id::text = al.entity_id))
             OR (LOWER(al.entity_type) = 'event' AND EXISTS (SELECT 1 FROM test_events te WHERE te.id::text = al.entity_id))
             OR (LOWER(al.entity_type) = 'booking' AND EXISTS (SELECT 1 FROM test_bookings tb WHERE tb.id::text = al.entity_id))
             OR (LOWER(al.entity_type) IN ('vendor', 'vendor_profile') AND EXISTS (SELECT 1 FROM test_vendor_profiles tvp WHERE tvp.id::text = al.entity_id))
             ${includeFinancials ? "OR (LOWER(al.entity_type) = 'payment' AND EXISTS (SELECT 1 FROM test_payments tp WHERE tp.id::text = al.entity_id))" : ''}
           )` : ''}
       ) activity
       ORDER BY created_at DESC, type, id DESC
       LIMIT 10`,
      []),
    query(
      `SELECT b.id, 'BK-' || LPAD(b.id::text, 6, '0') AS reference,
              u.full_name AS customer_name, e.title AS event_title,
              vp.business_name AS provider_name, b.created_at, b.quoted_amount AS amount,
              UPPER(BTRIM(b.currency)) AS currency, b.status,
              ${includeFinancials ? `COALESCE((
                SELECT p.status
                FROM visible_payments p
                WHERE p.booking_id = b.id
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 1
              ), 'unpaid')` : "'unavailable'::text"} AS payment_status
       FROM visible_bookings b
       JOIN visible_events e ON e.id = b.event_id
       JOIN visible_users u ON u.id = e.organizer_id
       JOIN visible_vendor_profiles vp ON vp.id = b.vendor_id
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT 10`,
      []),
    query(
      `SELECT id, title, start_date, status
       FROM visible_events
       WHERE start_date >= CURRENT_DATE
         AND status IN ('active', 'published', 'upcoming', 'open')
       ORDER BY start_date ASC, id ASC
       LIMIT 10`,
      []),
    query(
       `, periods AS (
          SELECT generate_series(
            ${periodStartExpression},
            ${periodEndExpression},
            INTERVAL '${period.granularity === 'monthly' ? '1 month' : '1 day'}'
          )::date AS period
        ),
        event_totals AS (
          SELECT ${bucketExpression} AS period, COUNT(*)::int AS total
          FROM visible_events
          WHERE ${buildCreatedAtDateFilter(period, 'created_at', 1, 3).sql}
          GROUP BY 1
        ),
        booking_totals AS (
          SELECT ${bucketExpression} AS period, COUNT(*)::int AS total
          FROM visible_bookings
          WHERE ${buildCreatedAtDateFilter(period, 'created_at', 1, 3).sql}
          GROUP BY 1
        ),
        user_totals AS (
          SELECT ${bucketExpression} AS period, COUNT(*)::int AS total
          FROM visible_users
          WHERE ${buildCreatedAtDateFilter(period, 'created_at', 1, 3).sql}
          GROUP BY 1
        )${includeFinancials ? `,
        revenue_totals AS (
          SELECT ${period.granularity === 'monthly'
            ? "date_trunc('month', p.created_at AT TIME ZONE $3)::date"
            : '(p.created_at AT TIME ZONE $3)::date'} AS period,
                 COALESCE(SUM(${refundAdjustedAmountSql('p')}), 0)::numeric AS total
          FROM visible_payments p
          WHERE ${buildCreatedAtDateFilter(period, 'p.created_at', 1, 3).sql}
            AND p.status IN ('paid', 'partially_refunded')
            AND p.amount <> 'NaN'::numeric
            AND UPPER(BTRIM(p.currency)) = $4
          GROUP BY 1
        )` : ''}
        SELECT TO_CHAR(periods.period, '${period.granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD'}') AS period,
               COALESCE(event_totals.total, 0)::int AS events,
               COALESCE(booking_totals.total, 0)::int AS bookings,
               COALESCE(user_totals.total, 0)::int AS users,
               ${includeFinancials ? 'COALESCE(revenue_totals.total, 0)::text' : "'0'::text"} AS revenue
        FROM periods
        LEFT JOIN event_totals USING (period)
        LEFT JOIN booking_totals USING (period)
        LEFT JOIN user_totals USING (period)
        ${includeFinancials ? 'LEFT JOIN revenue_totals USING (period)' : ''}
        ORDER BY periods.period`,
       includeFinancials
         ? [period.from, period.to, settings.report_timezone, settings.platform_currency]
         : [period.from, period.to, settings.report_timezone]),
    query(
       `SELECT
          (SELECT COUNT(*)::int FROM visible_events
           WHERE ${buildCreatedAtDateFilter(previousPeriod, 'created_at', 1, 3).sql}) AS events,
          (SELECT COUNT(*)::int FROM visible_bookings
           WHERE ${buildCreatedAtDateFilter(previousPeriod, 'created_at', 1, 3).sql}) AS bookings,
          (SELECT COUNT(*)::int FROM visible_users
           WHERE ${buildCreatedAtDateFilter(previousPeriod, 'created_at', 1, 3).sql}) AS users
          ${includeFinancials ? `,
          (SELECT COALESCE(SUM(${refundAdjustedAmountSql('p')}), 0)::text
           FROM visible_payments p
           WHERE ${buildCreatedAtDateFilter(previousPeriod, 'p.created_at', 1, 3).sql}
             AND p.status IN ('paid', 'partially_refunded')
             AND p.amount <> 'NaN'::numeric
             AND UPPER(BTRIM(p.currency)) = $4) AS revenue` : ''}`,
       includeFinancials
         ? [previousPeriod.from, previousPeriod.to, settings.report_timezone, settings.platform_currency]
         : [previousPeriod.from, previousPeriod.to, settings.report_timezone]),
    includeFinancials ? queryRows(database,
       `SELECT COALESCE(SUM(${refundAdjustedAmountSql('p')}), 0)::text AS total
        FROM visible_payments p
        WHERE p.status IN ('paid', 'partially_refunded')
          AND p.amount <> 'NaN'::numeric
          AND UPPER(BTRIM(p.currency)) = $1`,
       [settings.platform_currency]) : Promise.resolve([]),
  ]);

  const activityKeys = periodKeys(period);
  const registrationCounts = new Map(registrations.map((row) => [row.period, numberValue(row.total)]));
  const bookingCounts = new Map(bookingSeries.map((row) => [row.period, numberValue(row.total)]));
  const revenueByPeriodCurrency = new Map(
    revenueSeries.map((row) => [`${row.period}:${row.currency}`, numberValue(row.total)]),
  );
  const currencies = [...new Set(revenueSeries.map((row) => row.currency)
    .filter((currency) => supportedCurrencyCodes.includes(currency)))].sort();
  const providerCount = numberValue(users[0]?.providers);
  const analyticsRows = analytics.map((row) => ({
    period: row.period,
    events: numberValue(row.events),
    bookings: numberValue(row.bookings),
    users: numberValue(row.users),
    revenue: numberValue(row.revenue),
  }));
  const previous = previousTotals[0] || {};
  const currentPeriodTotals = {
    events: sumValues(analyticsRows, 'events'),
    bookings: sumValues(analyticsRows, 'bookings'),
    users: sumValues(analyticsRows, 'users'),
    revenue: sumValues(analyticsRows, 'revenue'),
  };
  const previousPeriodTotals = {
    events: numberValue(previous.events),
    bookings: numberValue(previous.bookings),
    users: numberValue(previous.users),
    revenue: numberValue(previous.revenue),
  };
  const checkedAt = new Date().toISOString();
  const parsedFrontendLastCheck = frontendLastCheck && Number.isFinite(Date.parse(frontendLastCheck))
    ? new Date(frontendLastCheck).toISOString()
    : null;
  const frontendIsFresh = parsedFrontendLastCheck
    && Date.now() - Date.parse(parsedFrontendLastCheck) <= 120_000;

  return {
    period: { from: period.from, to: period.to },
    users: {
      total: numberValue(users[0]?.total),
      administrators: numberValue(users[0]?.administrators),
      customers: numberValue(users[0]?.customers),
      providers: providerCount,
    },
    vendors: {
      total: numberValue(vendors[0]?.total),
      verified: Math.min(numberValue(vendors[0]?.verified), providerCount),
      pending: Math.min(numberValue(vendors[0]?.pending), providerCount),
    },
    events: {
      total: numberValue(events[0]?.total),
      published: numberValue(events[0]?.published),
      pending: numberValue(events[0]?.pending),
      upcoming: numberValue(events[0]?.upcoming),
    },
    services: {
      total: numberValue(services[0]?.total),
      pending: numberValue(services[0]?.pending),
    },
    bookings: {
      total: numberValue(bookings[0]?.total),
      pending: numberValue(bookings[0]?.pending),
      confirmed: numberValue(bookings[0]?.confirmed),
      completed: numberValue(bookings[0]?.completed),
      cancelled: numberValue(bookings[0]?.cancelled),
    },
    ...(includeFinancials ? { payments: {
      total: numberValue(payments[0]?.total),
      successful: numberValue(payments[0]?.successful),
      pendingAuthorized: numberValue(payments[0]?.pending_authorized),
      refundRequests: numberValue(refunds[0]?.total),
    } } : {}),
    ...(includeFinancials ? {
      revenue: revenue
        .filter((row) => supportedCurrencyCodes.includes(row.currency))
        .map((row) => ({ currency: row.currency, total: numberValue(row.total) })),
    } : {}),
    charts: {
      registrations: activityKeys.map((key) => ({ period: key, total: registrationCounts.get(key) || 0 })),
      bookings: activityKeys.map((key) => ({ period: key, total: bookingCounts.get(key) || 0 })),
      ...(includeFinancials ? { revenue: activityKeys.flatMap((key) => currencies.map((currency) => ({
        period: key,
        currency,
        total: revenueByPeriodCurrency.get(`${key}:${currency}`) || 0,
      }))) } : {}),
    },
    kpis: {
      events: {
        value: numberValue(events[0]?.total),
        previousValue: previousPeriodTotals.events,
        periodValue: currentPeriodTotals.events,
        previousPeriodValue: previousPeriodTotals.events,
        changePercent: percentChange(currentPeriodTotals.events, previousPeriodTotals.events),
        sparkline: analyticsRows.map((row) => row.events),
      },
      bookings: {
        value: numberValue(bookings[0]?.total),
        previousValue: previousPeriodTotals.bookings,
        periodValue: currentPeriodTotals.bookings,
        previousPeriodValue: previousPeriodTotals.bookings,
        changePercent: percentChange(currentPeriodTotals.bookings, previousPeriodTotals.bookings),
        sparkline: analyticsRows.map((row) => row.bookings),
      },
      users: {
        value: numberValue(users[0]?.total),
        previousValue: previousPeriodTotals.users,
        periodValue: currentPeriodTotals.users,
        previousPeriodValue: previousPeriodTotals.users,
        changePercent: percentChange(currentPeriodTotals.users, previousPeriodTotals.users),
        sparkline: analyticsRows.map((row) => row.users),
      },
      ...(includeFinancials ? { revenue: {
        value: numberValue(platformRevenue[0]?.total),
        previousValue: previousPeriodTotals.revenue,
        periodValue: currentPeriodTotals.revenue,
        previousPeriodValue: previousPeriodTotals.revenue,
        changePercent: percentChange(currentPeriodTotals.revenue, previousPeriodTotals.revenue),
        sparkline: analyticsRows.map((row) => row.revenue),
      } } : {}),
    },
    analytics: {
      series: analyticsRows,
      granularity: period.granularity,
    },
    promo: {
      platformName: settings.platform_name,
      platformDescription: settings.platform_description,
      logoUrl: settings.branding_logo_url,
      imageUrl: settings.dashboard_promo_image_url,
      title: settings.dashboard_promo_title || settings.platform_name,
      description: settings.dashboard_promo_description || settings.platform_description,
      buttonLabel: settings.dashboard_promo_button_label,
      buttonUrl: settings.dashboard_promo_button_url,
    },
    meta: {
      lastUpdated: checkedAt,
      range: period.range,
      currency: settings.platform_currency,
      timezone: settings.report_timezone,
      appVersion: applicationVersion,
      environment,
    },
    recentActivity: normalizeActivity(recentActivity),
    recentBookings: recentBookings.map((row) => ({
      id: String(row.id),
      reference: row.reference,
      customer_name: row.customer_name,
      event_title: row.event_title,
      provider_name: row.provider_name,
      status: row.status,
      created_at: row.created_at,
      amount: numberValue(row.amount),
      currency: supportedCurrencyCodes.includes(row.currency) ? row.currency : null,
      payment_status: row.payment_status,
    })),
    upcomingEvents: upcomingEvents.map((row) => ({
      id: String(row.id),
      title: row.title,
      start_date: row.start_date,
      status: row.status,
    })),
    systemStatus: {
      overall: frontendIsFresh ? 'operational' : 'degraded',
      backend: { status: 'connected', lastCheck: checkedAt },
      database: { status: 'connected', latencyMs: databaseLatencyMs, lastCheck: databaseCheckedAt },
      frontend: {
        status: frontendIsFresh ? 'connected' : parsedFrontendLastCheck ? 'disconnected' : 'unknown',
        lastCheck: parsedFrontendLastCheck,
      },
    },
  };
}
