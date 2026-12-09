import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { loadSystemSettings } from '../lib/systemSettings.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

const ranges = Object.freeze({
  '7d': { unit: 'day', labelStyle: { month: 'short', day: 'numeric' } },
  '30d': { unit: 'day', labelStyle: { month: 'short', day: 'numeric' } },
  '12m': { unit: 'month', labelStyle: { month: 'short', year: '2-digit' } },
});

const reportSections = [
  'overview',
  'events',
  'services',
  'bookings',
  'customers',
  'finance',
  'products',
];
const eventStatuses = [
  'draft', 'pending_approval', 'active', 'published', 'booked', 'in_progress',
  'completed', 'rejected', 'cancelled', 'upcoming', 'open',
];
const bookingStatuses = [
  'requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress',
  'completed', 'rejected', 'cancelled',
];
const paymentStatuses = [
  'pending', 'authorized', 'paid', 'partially_refunded', 'refunded',
  'refund_pending', 'failed', 'cancelled',
];
const providerReportsQuerySchema = z.object({
  section: z.enum(reportSections).default('overview'),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  eventCategory: z.string().trim().min(1).max(80).optional(),
  eventStatus: z.enum(eventStatuses).optional(),
  serviceCategoryId: z.coerce.number().int().positive().optional(),
  bookingStatus: z.enum(bookingStatuses).optional(),
  paymentStatus: z.enum(paymentStatuses).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  productId: z.coerce.number().int().positive().optional(),
  vendorId: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(20),
}).strict();

function providerDashboardAccess(req, res, next) {
  if (req.platformUser?.role !== 'provider') {
    return res.status(403).json({ error: 'Provider access is required.' });
  }
  req.user = req.platformUser;
  req.permissions = req.platformUser.permissions;
  return requirePermission('dashboard.view')(req, res, next);
}

function providerReportsAccess(req, res, next) {
  if (req.platformUser?.role !== 'provider') {
    return res.status(403).json({ error: 'Provider access is required.' });
  }
  req.user = req.platformUser;
  req.permissions = req.platformUser.permissions;
  return requirePermission('dashboard.reports')(req, res, next);
}

function numberValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isValidReportDate(value) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidReportRange(from, to) {
  if (!isValidReportDate(from) || !isValidReportDate(to) || from > to) return false;
  const days = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86400000 + 1;
  return days <= 366;
}

function reportValues(userId, filters) {
  return [
    userId,
    filters.dateFrom,
    filters.dateTo,
    filters.serviceCategoryId || null,
    filters.eventCategory || null,
    filters.eventStatus || null,
    filters.bookingStatus || null,
    filters.paymentStatus || null,
    filters.customerId || null,
    filters.productId || null,
    filters.vendorId || null,
  ];
}

const reportParameterTypes = [
  'bigint',
  'date',
  'date',
  'bigint',
  'text',
  'text',
  'text',
  'text',
  'bigint',
  'bigint',
  'bigint',
];

function typeReportParameters(sql, values) {
  if (!Array.isArray(values) || values.length < 10) return sql;
  const parameters = reportParameterTypes
    .slice(0, values.length)
    .map((type, index) => `$${index + 1}::${type} AS parameter_${index + 1}`)
    .join(', ');
  const parameterCte = `report_parameters AS (SELECT ${parameters})`;
  return /^\s*WITH\s+/i.test(sql)
    ? sql.replace(/^(\s*WITH\s+)/i, (prefix) => `${prefix}${parameterCte}, `)
    : `WITH ${parameterCte} ${sql}`;
}

function reportPagination(page, pageSize, total) {
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

function reportStats(row = {}) {
  return {
    totalEvents: numberValue(row.total_events),
    publishedEvents: numberValue(row.published_events),
    draftEvents: numberValue(row.draft_events),
    completedEvents: numberValue(row.completed_events),
    eventRegistrations: numberValue(row.event_registrations),
    eventAttendance: numberValue(row.event_attendance),
    totalServices: numberValue(row.total_services),
    activeServices: numberValue(row.active_services),
    totalBookings: numberValue(row.total_bookings),
    pendingBookings: numberValue(row.pending_bookings),
    confirmedBookings: numberValue(row.confirmed_bookings),
    completedBookings: numberValue(row.completed_bookings),
    totalCustomers: numberValue(row.total_customers),
    newCustomers: numberValue(row.new_customers),
    activeCustomers: numberValue(row.active_customers),
    repeatCustomers: numberValue(row.repeat_customers),
    totalProducts: numberValue(row.total_products),
    productOrders: numberValue(row.product_orders),
    productRequests: numberValue(row.product_requests),
    bookingSuccessRate: numberValue(row.booking_success_rate),
  };
}

function mapDateRangeRows(rows, range) {
  const { labelStyle } = ranges[range];
  return rows.map((row) => ({
    period: row.period,
    label: new Intl.DateTimeFormat('en', { ...labelStyle, timeZone: 'UTC' }).format(new Date(row.period)),
    revenue: numberValue(row.revenue),
    bookings: numberValue(row.bookings),
    events: numberValue(row.events),
  }));
}

export function createPostgresProviderDashboardRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();

  router.get('/overview', providerDashboardAccess, asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const rangeResult = z.enum(['7d', '30d', '12m']).safeParse(req.query.range || '30d');
    if (!rangeResult.success) {
      return res.status(400).json({ error: 'Range must be 7d, 30d, or 12m.' });
    }

    const range = rangeResult.data;
    const settings = await loadSystemSettings(normalizedDatabase, ['platform_currency']);
    const currency = settings.platform_currency || 'ETB';
    const [statsResult, revenueResult, statusesResult, requestsResult, recentBookingsResult, eventsResult, reviewsResult, activityResult, recentServicesResult] =
      await Promise.all([
        normalizedDatabase.query(
          `SELECT
             (SELECT COUNT(*)::integer
              FROM events e
              WHERE e.organizer_id = $1 AND e.archived_at IS NULL) AS total_events,
             (SELECT COUNT(*)::integer
              FROM events e
              WHERE e.organizer_id = $1 AND e.archived_at IS NULL
                AND e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')) AS published_events,
             (SELECT COUNT(*)::integer
              FROM services s
              JOIN vendor_profiles vp ON vp.id = s.vendor_id
              WHERE vp.user_id = $1 AND s.status <> 'archived') AS total_services,
             (SELECT COUNT(*)::integer
              FROM services s
              JOIN vendor_profiles vp ON vp.id = s.vendor_id
              WHERE vp.user_id = $1 AND s.status = 'active') AS active_services,
             (SELECT COUNT(*)::integer
              FROM products p
              JOIN vendor_profiles vp ON vp.id = p.vendor_id
              WHERE vp.user_id = $1 AND p.status <> 'archived') AS total_products,
             (SELECT COUNT(*)::integer
              FROM bookings b
              JOIN vendor_profiles vp ON vp.id = b.vendor_id
              WHERE vp.user_id = $1) AS total_bookings,
             (SELECT COUNT(*)::integer
              FROM bookings b
              JOIN vendor_profiles vp ON vp.id = b.vendor_id
              WHERE vp.user_id = $1 AND b.status IN ('requested', 'under_review', 'quoted')) AS pending_requests,
             COALESCE((
               SELECT SUM(p.amount)
               FROM payments p
               JOIN bookings b ON b.id = p.booking_id
               JOIN vendor_profiles vp ON vp.id = b.vendor_id
               WHERE vp.user_id = $1 AND p.status = 'paid' AND p.currency = $2
                 AND p.created_at >= date_trunc('month', NOW())
             ), 0)::numeric(14, 2) AS revenue_this_month,
             COALESCE((
               SELECT AVG(r.rating)
               FROM reviews r
               JOIN bookings b ON b.id = r.booking_id
               JOIN vendor_profiles vp ON vp.id = b.vendor_id
               WHERE vp.user_id = $1 AND r.status = 'published'
             ), 0)::numeric(3, 2) AS average_rating,
             (SELECT COUNT(*)::integer
               FROM bookings b
               JOIN vendor_profiles vp ON vp.id = b.vendor_id
               WHERE vp.user_id = $1 AND b.status IN ('accepted', 'confirmed', 'in_progress')) AS confirmed_bookings,
             (SELECT COUNT(*)::integer
              FROM bookings b
              JOIN vendor_profiles vp ON vp.id = b.vendor_id
              WHERE vp.user_id = $1 AND b.status = 'completed') AS completed_bookings`,
          [userId, currency],
        ),
        normalizedDatabase.query(
          `WITH event_series AS (
             SELECT date_trunc($2, e.created_at) AS period, COUNT(*)::integer AS events
             FROM events e
             WHERE e.organizer_id = $1 AND e.archived_at IS NULL
                AND e.created_at >= CASE $4::text
                  WHEN '7d' THEN NOW() - INTERVAL '7 days'
                  WHEN '30d' THEN NOW() - INTERVAL '30 days'
                  ELSE NOW() - INTERVAL '12 months'
                END
             GROUP BY period
           ),
           booking_series AS (
             SELECT date_trunc($2, b.created_at) AS period, COUNT(*)::integer AS bookings
             FROM bookings b
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE vp.user_id = $1
               AND b.created_at >= CASE $4::text
                 WHEN '7d' THEN NOW() - INTERVAL '7 days'
                 WHEN '30d' THEN NOW() - INTERVAL '30 days'
                 ELSE NOW() - INTERVAL '12 months'
               END
             GROUP BY period
           ),
           revenue_series AS (
             SELECT date_trunc($2, p.created_at) AS period,
                    SUM(p.amount)::numeric(14, 2) AS revenue
             FROM payments p
             JOIN bookings b ON b.id = p.booking_id
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE vp.user_id = $1 AND p.status = 'paid' AND p.currency = $3
               AND p.created_at >= CASE $4::text
                 WHEN '7d' THEN NOW() - INTERVAL '7 days'
                 WHEN '30d' THEN NOW() - INTERVAL '30 days'
                 ELSE NOW() - INTERVAL '12 months'
               END
             GROUP BY period
           )
           SELECT COALESCE(event_series.period, booking_series.period, revenue_series.period) AS period,
                  COALESCE(revenue_series.revenue, 0)::numeric(14, 2) AS revenue,
                  COALESCE(booking_series.bookings, 0)::integer AS bookings,
                  COALESCE(event_series.events, 0)::integer AS events
           FROM event_series
           FULL OUTER JOIN booking_series USING (period)
           FULL OUTER JOIN revenue_series
             ON revenue_series.period = COALESCE(event_series.period, booking_series.period)
           ORDER BY period`,
          [userId, ranges[range].unit, currency, range],
        ),
        normalizedDatabase.query(
          `SELECT b.status, COUNT(*)::integer AS count
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           WHERE vp.user_id = $1
           GROUP BY b.status
           ORDER BY b.status`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.created_at,
                  e.title AS event_title, e.start_date, u.full_name AS customer_name
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           JOIN users u ON u.id = e.organizer_id
           WHERE vp.user_id = $1 AND b.status IN ('requested', 'under_review', 'quoted')
           ORDER BY b.created_at DESC, b.id DESC
           LIMIT 5`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT b.id, b.service_description, b.status, b.created_at, b.quoted_amount, b.currency,
                  e.title AS event_title, e.start_date, u.full_name AS customer_name
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           LEFT JOIN events e ON e.id = b.event_id
           LEFT JOIN users u ON u.id = e.organizer_id
           WHERE vp.user_id = $1
           ORDER BY b.created_at DESC, b.id DESC
           LIMIT 5`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT e.id, e.title, e.start_date, e.city, e.venue, e.status
           FROM events e
           WHERE e.organizer_id = $1 AND e.archived_at IS NULL AND e.start_date >= NOW()
             AND e.status NOT IN ('cancelled', 'rejected', 'completed')
           ORDER BY e.start_date ASC, e.id ASC
           LIMIT 5`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT r.id, r.rating, r.comment, r.created_at,
                  u.full_name AS customer_name, b.service_description
           FROM reviews r
           JOIN bookings b ON b.id = r.booking_id
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           JOIN users u ON u.id = e.organizer_id
           WHERE vp.user_id = $1 AND r.status = 'published'
           ORDER BY r.created_at DESC, r.id DESC
           LIMIT 5`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT activity.id, activity.type, activity.title, activity.description,
                  activity.created_at
           FROM (
             SELECT 'booking-' || b.id::text AS id, 'booking'::text AS type,
                    'New booking request'::text AS title,
                    b.service_description AS description, b.created_at
             FROM bookings b
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE vp.user_id = $1 AND b.status IN ('requested', 'under_review', 'quoted')
             UNION ALL
             SELECT 'payment-' || p.id::text AS id, 'payment'::text AS type,
                    'Payment received'::text AS title,
                    b.service_description AS description, p.created_at
             FROM payments p
             JOIN bookings b ON b.id = p.booking_id
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE vp.user_id = $1 AND p.status = 'paid'
             UNION ALL
             SELECT 'review-' || r.id::text AS id, 'review'::text AS type,
                    'New review'::text AS title,
                    b.service_description AS description, r.created_at
             FROM reviews r
             JOIN bookings b ON b.id = r.booking_id
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE vp.user_id = $1 AND r.status = 'published'
           ) activity
           ORDER BY activity.created_at DESC
           LIMIT 8`,
          [userId],
        ),
        normalizedDatabase.query(
          `SELECT s.id, s.title, s.price, s.currency, s.status,
                  sc.name AS category, s.created_at
           FROM services s
           JOIN vendor_profiles vp ON vp.id = s.vendor_id
           LEFT JOIN service_categories sc ON sc.id = s.category_id
           WHERE vp.user_id = $1 AND s.status <> 'archived'
           ORDER BY s.created_at DESC, s.id DESC
           LIMIT 5`,
          [userId],
        ),
      ]);

    const stats = statsResult.rows[0] || {};
    return res.json({
      success: true,
      data: {
        currency,
        stats: {
          totalEvents: numberValue(stats.total_events),
          publishedEvents: numberValue(stats.published_events),
          totalServices: numberValue(stats.total_services),
          activeServices: numberValue(stats.active_services),
          totalProducts: numberValue(stats.total_products),
          totalBookings: numberValue(stats.total_bookings),
          pendingRequests: numberValue(stats.pending_requests),
          confirmedBookings: numberValue(stats.confirmed_bookings),
          completedBookings: numberValue(stats.completed_bookings),
          revenueThisMonth: numberValue(stats.revenue_this_month),
          averageRating: numberValue(stats.average_rating),
        },
        revenue: mapDateRangeRows(revenueResult.rows, range),
        bookingsByStatus: statusesResult.rows.map((row) => ({
          status: row.status,
          count: numberValue(row.count),
        })),
        pendingRequests: requestsResult.rows.map((row) => ({
          id: Number(row.id),
          service: row.service_description,
          event: row.event_title,
          customer: row.customer_name,
          eventDate: row.start_date,
          createdAt: row.created_at,
          amount: numberValue(row.quoted_amount),
          currency: String(row.currency || currency).trim(),
        })),
        recentBookings: recentBookingsResult.rows.map((row) => ({
          id: Number(row.id),
          service: row.service_description,
          status: row.status,
          customer: row.customer_name,
          event: row.event_title,
          eventDate: row.start_date,
          createdAt: row.created_at,
          amount: numberValue(row.quoted_amount),
          currency: String(row.currency || currency).trim(),
        })),
        upcomingEvents: eventsResult.rows.map((row) => ({
          id: Number(row.id),
          title: row.title,
          startDate: row.start_date,
          location: [row.venue, row.city].filter(Boolean).join(', '),
          status: row.status,
        })),
        reviews: reviewsResult.rows.map((row) => ({
          id: Number(row.id),
          customer: row.customer_name,
          service: row.service_description,
          rating: numberValue(row.rating),
          comment: row.comment,
          createdAt: row.created_at,
        })),
        activity: activityResult.rows.map((row) => ({
          id: row.id,
          type: row.type,
          title: row.title,
          description: row.description,
          createdAt: row.created_at,
        })),
        recentServices: recentServicesResult.rows.map((row) => ({
          id: Number(row.id),
          title: row.title,
          category: row.category,
          price: numberValue(row.price),
          currency: String(row.currency || currency).trim(),
          status: row.status,
          createdAt: row.created_at,
        })),
      },
    });
  }));

  router.get('/reports', providerReportsAccess, asyncHandler(async (req, res) => {
    const parsed = providerReportsQuerySchema.safeParse(req.query);
    if (!parsed.success || !isValidReportRange(parsed.data.dateFrom, parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Report filters are invalid. Select a valid date range of 366 days or less.' });
    }

    const filters = parsed.data;
    const userId = req.user.id;
    const permissions = new Set(req.permissions || []);
    const access = {
      events: permissions.has('events.view_own') || permissions.has('events.manage_own'),
      services: permissions.has('services.view') || permissions.has('services.manage_own'),
      bookings: permissions.has('bookings.view_own'),
      finance: permissions.has('payments.view_own'),
    };
    access.customers = access.bookings || access.events;
    access.products = permissions.has('services.manage_own');

    const requiredPermission = {
      events: access.events,
      services: access.services,
      bookings: access.bookings,
      customers: access.customers,
      finance: access.finance,
      products: access.products,
      overview: true,
    }[filters.section];
    if (!requiredPermission) {
      return res.status(403).json({ error: 'You do not have permission to view this report section.' });
    }

    const values = reportValues(userId, filters);
    const queryReport = (sql, queryValues = []) => normalizedDatabase.query(
      typeReportParameters(sql, queryValues),
      queryValues,
    );
    const offset = (filters.page - 1) * filters.pageSize;
    const eventCondition = `e.organizer_id = $1 AND e.archived_at IS NULL
      AND e.created_at >= $2::date AND e.created_at < ($3::date + INTERVAL '1 day')
      AND ($5::text IS NULL OR e.event_type = $5)
      AND ($6::text IS NULL OR e.status = $6)
      AND ($9::bigint IS NULL OR EXISTS (
        SELECT 1 FROM event_ticket_bookings customer_ticket
        WHERE customer_ticket.event_id = e.id AND customer_ticket.customer_id = $9))
      AND ($11::bigint IS NULL OR EXISTS (
        SELECT 1 FROM bookings vendor_booking
        WHERE vendor_booking.event_id = e.id AND vendor_booking.vendor_id = $11))`;
    const bookingCondition = `vp.user_id = $1
      AND b.created_at >= $2::date AND b.created_at < ($3::date + INTERVAL '1 day')
      AND ($4::bigint IS NULL OR s.category_id = $4)
      AND ($5::text IS NULL OR e.event_type = $5)
      AND ($6::text IS NULL OR e.status = $6)
      AND ($7::text IS NULL OR b.status = $7)
      AND ($8::text IS NULL OR EXISTS (
        SELECT 1 FROM payments filtered_payment
        WHERE filtered_payment.booking_id = b.id AND filtered_payment.status = $8))
      AND ($9::bigint IS NULL OR e.organizer_id = $9)
      AND ($11::bigint IS NULL OR b.vendor_id = $11)`;
    const paymentCondition = `vp.user_id = $1
      AND p.created_at >= $2::date AND p.created_at < ($3::date + INTERVAL '1 day')
      AND ($4::bigint IS NULL OR EXISTS (
        SELECT 1 FROM services filtered_service
        WHERE filtered_service.id = b.service_id AND filtered_service.category_id = $4))
      AND ($7::text IS NULL OR b.status = $7)
      AND ($8::text IS NULL OR p.status = $8)
      AND ($9::bigint IS NULL OR e.organizer_id = $9)
      AND ($11::bigint IS NULL OR b.vendor_id = $11)`;
    const serviceCondition = `vp.user_id = $1 AND s.status <> 'archived'
      AND s.created_at >= $2::date AND s.created_at < ($3::date + INTERVAL '1 day')
      AND ($4::bigint IS NULL OR s.category_id = $4)`;
    const productCondition = `vp.user_id = $1
      AND p.created_at >= $2::date AND p.created_at < ($3::date + INTERVAL '1 day')
      AND ($4::bigint IS NULL OR p.category_id = $4)
      AND ($10::bigint IS NULL OR p.id = $10)`;
    const customerBranches = [];
    if (access.bookings) {
      customerBranches.push(
        `SELECT e.organizer_id AS customer_id, b.created_at, b.status
         FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
         JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
         WHERE ${bookingCondition}`,
      );
    }
    if (access.events) {
      customerBranches.push(
        `SELECT tb.customer_id, tb.created_at, tb.booking_status AS status
         FROM event_ticket_bookings tb JOIN events e ON e.id = tb.event_id
        WHERE ${eventCondition} AND ($9::bigint IS NULL OR tb.customer_id = $9)`,
      );
    }
    const customerActivityCte = `WITH customer_activity AS (${customerBranches.join(' UNION ALL ')})`;

    const statsQueries = await Promise.all([
      access.events ? queryReport(
        `SELECT COUNT(*)::int AS total_events,
                COUNT(*) FILTER (WHERE e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress'))::int AS published_events,
                COUNT(*) FILTER (WHERE e.status = 'draft')::int AS draft_events,
                COUNT(*) FILTER (WHERE e.status = 'completed')::int AS completed_events,
                (SELECT COALESCE(SUM(g.attending_party_size), 0)::int
                 FROM event_guests g JOIN events eg ON eg.id = g.event_id
                 WHERE eg.organizer_id = $1 AND eg.archived_at IS NULL AND g.deleted_at IS NULL
                   AND eg.created_at >= $2::date AND eg.created_at < ($3::date + INTERVAL '1 day')
                   AND $9::bigint IS NULL
                   AND ($5::text IS NULL OR eg.event_type = $5)
                   AND ($6::text IS NULL OR eg.status = $6)
                   AND g.rsvp_status = 'attending') +
                (SELECT COALESCE(SUM(tb.quantity), 0)::int
                 FROM event_ticket_bookings tb
                 JOIN event_ticket_attendance ta ON ta.booking_id = tb.id
                 JOIN events te ON te.id = tb.event_id
                 WHERE te.organizer_id = $1 AND te.archived_at IS NULL
                   AND te.created_at >= $2::date AND te.created_at < ($3::date + INTERVAL '1 day')
                   AND ($9::bigint IS NULL OR tb.customer_id = $9)
                   AND ($5::text IS NULL OR te.event_type = $5)
                   AND ($6::text IS NULL OR te.status = $6)
                   AND tb.booking_status = 'confirmed'
                   AND ta.checked_in_at IS NOT NULL) AS event_attendance,
                (SELECT COUNT(*)::int FROM event_guests g JOIN events eg ON eg.id = g.event_id
                 WHERE eg.organizer_id = $1 AND eg.archived_at IS NULL AND g.deleted_at IS NULL
                   AND eg.created_at >= $2::date AND eg.created_at < ($3::date + INTERVAL '1 day')
                   AND $9::bigint IS NULL
                   AND ($5::text IS NULL OR eg.event_type = $5)
                   AND ($6::text IS NULL OR eg.status = $6)) +
                (SELECT COALESCE(SUM(tb.quantity), 0)::int
                 FROM event_ticket_bookings tb JOIN events te ON te.id = tb.event_id
                 WHERE te.organizer_id = $1 AND te.archived_at IS NULL
                   AND te.created_at >= $2::date AND te.created_at < ($3::date + INTERVAL '1 day')
                   AND ($9::bigint IS NULL OR tb.customer_id = $9)
                   AND ($5::text IS NULL OR te.event_type = $5)
                   AND ($6::text IS NULL OR te.status = $6)) AS event_registrations
         FROM events e WHERE ${eventCondition}`,
        values,
      ) : Promise.resolve(null),
      access.services ? queryReport(
        `SELECT COUNT(*)::int AS total_services,
                COUNT(*) FILTER (WHERE s.status = 'active')::int AS active_services
         FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
         WHERE ${serviceCondition}`,
        values.slice(0, 4),
      ) : Promise.resolve(null),
      access.bookings ? queryReport(
        `SELECT COUNT(*)::int AS total_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('requested', 'under_review', 'quoted'))::int AS pending_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress'))::int AS confirmed_bookings,
                COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed_bookings,
                COUNT(DISTINCT e.organizer_id)::int AS total_customers,
                COUNT(DISTINCT e.organizer_id) FILTER (WHERE u.created_at >= $2::date
                  AND u.created_at < ($3::date + INTERVAL '1 day'))::int AS new_customers,
                COUNT(DISTINCT e.organizer_id) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress', 'completed'))::int AS active_customers,
                CASE WHEN COUNT(*) = 0 THEN 0
                  ELSE ROUND(100.0 * COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress', 'completed')) / COUNT(*), 1)
                END AS booking_success_rate
         FROM bookings b
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         JOIN events e ON e.id = b.event_id
         JOIN users u ON u.id = e.organizer_id
         LEFT JOIN services s ON s.id = b.service_id
         WHERE ${bookingCondition}`,
        values,
      ) : Promise.resolve(null),
      access.products ? queryReport(
        `SELECT COUNT(*)::int AS total_products,
                (SELECT COUNT(*)::int FROM product_orders o
                 JOIN vendor_profiles ovp ON ovp.id = o.vendor_id
                 WHERE ovp.user_id = $1 AND o.created_at >= $2::date
                   AND o.created_at < ($3::date + INTERVAL '1 day')
                   AND ($10::bigint IS NULL OR EXISTS (
                     SELECT 1 FROM product_order_items oi
                     WHERE oi.order_id = o.id AND oi.product_id = $10))
                   AND ($4::bigint IS NULL OR EXISTS (
                     SELECT 1 FROM product_order_items oi
                     JOIN products category_product ON category_product.id = oi.product_id
                     WHERE oi.order_id = o.id AND category_product.category_id = $4))
                   AND ($9::bigint IS NULL OR o.customer_id = $9))
                   AS product_orders,
                (SELECT COUNT(*)::int FROM product_requests r
                 JOIN vendor_profiles rvp ON rvp.id = r.vendor_id
                 WHERE rvp.user_id = $1 AND r.created_at >= $2::date
                   AND r.created_at < ($3::date + INTERVAL '1 day')
                   AND ($10::bigint IS NULL OR r.product_id = $10)
                   AND ($9::bigint IS NULL OR r.customer_id = $9)
                   AND ($4::bigint IS NULL OR EXISTS (
                     SELECT 1 FROM products category_product
                     WHERE category_product.id = r.product_id AND category_product.category_id = $4))
                ) AS product_requests
         FROM products p JOIN vendor_profiles vp ON vp.id = p.vendor_id
         WHERE ${productCondition}`,
        values.slice(0, 10),
      ) : Promise.resolve(null),
    ]);

    const statsRows = statsQueries.map((result) => result?.rows?.[0] || {});
    const eventStats = statsRows[0];
    const serviceStats = statsRows[1];
    const bookingStats = statsRows[2];
    const productStats = statsRows[3];
    const customerSummaryResult = access.customers ? await queryReport(
      `${customerActivityCte},
       customer_rollup AS (
         SELECT customer_id, COUNT(*) AS activity_count,
                BOOL_OR(status IN ('accepted', 'confirmed', 'in_progress', 'completed')) AS active
         FROM customer_activity GROUP BY customer_id
       )
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE u.created_at >= $2::date
                AND u.created_at < ($3::date + INTERVAL '1 day'))::int AS new_customers,
              COUNT(*) FILTER (WHERE customer_rollup.active)::int AS active_customers,
              COUNT(*) FILTER (WHERE customer_rollup.activity_count > 1)::int AS repeat_customers
       FROM customer_rollup JOIN users u ON u.id = customer_rollup.customer_id`,
      values,
    ) : null;
    const customerSummary = customerSummaryResult?.rows?.[0] || {};
    const summary = reportStats({
      ...eventStats,
      ...serviceStats,
      ...bookingStats,
      ...productStats,
      total_customers: customerSummary.total,
      new_customers: customerSummary.new_customers,
      active_customers: customerSummary.active_customers,
      repeat_customers: customerSummary.repeat_customers,
    });

    const [financeResult, eventCategoriesResult, serviceCategoriesResult, productsResult, customersResult, vendorsResult] = await Promise.all([
      access.finance ? queryReport(
        `SELECT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS gross_revenue,
                COALESCE(SUM(p.amount - refunds.refunded)
                  FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS net_revenue,
                COALESCE(SUM(refunds.refunded), 0) AS refunds,
                COUNT(*) FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded'))::int AS successful_payments,
                COUNT(*) FILTER (WHERE p.status IN ('pending', 'authorized'))::int AS pending_payments,
                COUNT(*) FILTER (WHERE p.status = 'failed')::int AS failed_payments
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         JOIN events e ON e.id = b.event_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(r.amount), 0) AS refunded
           FROM refund_requests r
           WHERE r.payment_id = p.id AND r.status = 'succeeded'
         ) refunds ON TRUE
         WHERE ${paymentCondition}
         GROUP BY UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB'))
         ORDER BY 1`,
        values,
      ) : Promise.resolve(null),
      access.events ? queryReport(
        `SELECT DISTINCT e.event_type AS value FROM events e
         WHERE e.organizer_id = $1 AND e.archived_at IS NULL
           AND NULLIF(BTRIM(e.event_type), '') IS NOT NULL ORDER BY value`,
        [userId],
      ) : Promise.resolve(null),
      access.services ? queryReport(
        `SELECT DISTINCT sc.id, sc.name FROM service_categories sc
         JOIN services s ON s.category_id = sc.id
         JOIN vendor_profiles vp ON vp.id = s.vendor_id
         WHERE vp.user_id = $1 AND s.status <> 'archived' ORDER BY sc.name`,
        [userId],
      ) : Promise.resolve(null),
      access.products ? queryReport(
        `SELECT p.id, p.name FROM products p JOIN vendor_profiles vp ON vp.id = p.vendor_id
         WHERE vp.user_id = $1 AND p.status <> 'archived' ORDER BY p.name`,
        [userId],
      ) : Promise.resolve(null),
      access.customers ? queryReport(
        `${customerActivityCte}
         SELECT DISTINCT customer_id AS id FROM customer_activity ORDER BY customer_id`,
        values,
      ) : Promise.resolve(null),
      access.events ? queryReport(
        `SELECT DISTINCT vp.id, vp.business_name FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE e.organizer_id = $1 AND e.archived_at IS NULL ORDER BY vp.business_name`,
        [userId],
      ) : Promise.resolve(null),
    ]);

    const finance = (financeResult?.rows || []).map((row) => ({
      currency: row.currency,
      grossRevenue: numberValue(row.gross_revenue),
      netRevenue: numberValue(row.net_revenue),
      refunds: numberValue(row.refunds),
      successfulPayments: numberValue(row.successful_payments),
      pendingPayments: numberValue(row.pending_payments),
      failedPayments: numberValue(row.failed_payments),
    }));
    summary.revenueByCurrency = finance.map(({ currency, netRevenue }) => ({ currency, amount: netRevenue }));

    const filterOptions = {
      eventCategories: (eventCategoriesResult?.rows || []).map((row) => row.value),
      serviceCategories: (serviceCategoriesResult?.rows || []).map((row) => ({ id: Number(row.id), name: row.name })),
      products: (productsResult?.rows || []).map((row) => ({ id: Number(row.id), name: row.name })),
      customers: (customersResult?.rows || []).map((row) => ({ id: Number(row.id), label: `Customer #${row.id}` })),
      vendors: (vendorsResult?.rows || []).map((row) => ({ id: Number(row.id), name: row.business_name })),
    };
    let details = {};
    let pagination = reportPagination(filters.page, filters.pageSize, 0);

    if (filters.section === 'overview') {
      const [eventTrend, bookingTrend, customerGrowth, revenueTrend, servicePerformance, statusDistribution, activity] =
        await Promise.all([
          access.events ? queryReport(
            `SELECT DATE_TRUNC('month', e.created_at)::date AS period, COUNT(*)::int AS events
             FROM events e WHERE ${eventCondition}
             GROUP BY period ORDER BY period`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.bookings ? queryReport(
            `SELECT DATE_TRUNC('month', b.created_at)::date AS period, COUNT(*)::int AS bookings
             FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
             JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
             WHERE ${bookingCondition} GROUP BY period ORDER BY period`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.customers ? queryReport(
            `${customerActivityCte}
             SELECT DATE_TRUNC('month', u.created_at)::date AS period,
                    COUNT(DISTINCT ca.customer_id)::int AS customers
             FROM customer_activity ca JOIN users u ON u.id = ca.customer_id
             WHERE u.created_at >= $2::date AND u.created_at < ($3::date + INTERVAL '1 day')
             GROUP BY period ORDER BY period`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.finance ? queryReport(
            `SELECT DATE_TRUNC('month', p.created_at)::date AS period,
                    UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                    COALESCE(SUM(p.amount - refunds.refunded)
                      FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS net_revenue
             FROM payments p JOIN bookings b ON b.id = p.booking_id
             JOIN vendor_profiles vp ON vp.id = b.vendor_id
             JOIN events e ON e.id = b.event_id
             LEFT JOIN LATERAL (
               SELECT COALESCE(SUM(r.amount), 0) AS refunded
               FROM refund_requests r WHERE r.payment_id = p.id AND r.status = 'succeeded'
             ) refunds ON TRUE
             WHERE ${paymentCondition}
             GROUP BY 1, 2 ORDER BY 1, 2`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.services && access.bookings ? queryReport(
            `SELECT COALESCE(s.title, b.service_description) AS service,
                    COUNT(*)::int AS bookings
             FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
             JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
             WHERE ${bookingCondition}
             GROUP BY COALESCE(s.title, b.service_description)
             ORDER BY bookings DESC, service LIMIT 8`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.bookings ? queryReport(
            `SELECT b.status, COUNT(*)::int AS count
             FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
             JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
             WHERE ${bookingCondition} GROUP BY b.status ORDER BY b.status`,
            values,
          ) : Promise.resolve({ rows: [] }),
          access.bookings ? queryReport(
            `SELECT activity.type, activity.description, activity.status, activity.created_at
             FROM (
               SELECT 'booking'::text AS type, COALESCE(s.title, b.service_description) AS description,
                      b.status, b.created_at
               FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
               JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
               WHERE ${bookingCondition}
               UNION ALL
               SELECT 'payment'::text AS type, COALESCE(s.title, b.service_description) AS description,
                      p.status, p.created_at
               FROM payments p JOIN bookings b ON b.id = p.booking_id
               JOIN vendor_profiles vp ON vp.id = b.vendor_id
               JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
               WHERE ${paymentCondition}
             ) activity ORDER BY activity.created_at DESC LIMIT 8`,
            values,
          ) : Promise.resolve({ rows: [] }),
        ]);
      details = {
        eventPerformance: eventTrend.rows.map((row) => ({ period: row.period, events: numberValue(row.events) })),
        bookingTrend: bookingTrend.rows.map((row) => ({ period: row.period, bookings: numberValue(row.bookings) })),
        customerGrowth: customerGrowth.rows.map((row) => ({ period: row.period, customers: numberValue(row.customers) })),
        revenueTrend: revenueTrend.rows.map((row) => ({
          period: row.period,
          currency: row.currency,
          amount: numberValue(row.net_revenue),
        })),
        servicePerformance: servicePerformance.rows.map((row) => ({
          service: row.service,
          bookings: numberValue(row.bookings),
        })),
        bookingStatus: statusDistribution.rows.map((row) => ({ status: row.status, count: numberValue(row.count) })),
        recentActivity: activity.rows.map((row) => ({
          type: row.type,
          description: row.description,
          status: row.status,
          createdAt: row.created_at,
        })),
        financeAvailability: {
          commissionsConfigured: false,
          payoutsConfigured: false,
        },
      };
    } else if (filters.section === 'events') {
      const eventCount = await queryReport(
        `SELECT COUNT(*)::int AS total FROM events e WHERE ${eventCondition}`,
        values,
      );
      const rows = await queryReport(
        `SELECT e.id, e.title, e.event_type, e.start_date, e.status, e.capacity,
                COALESCE(guests.registrations, 0)::int + COALESCE(tickets.registrations, 0)::int AS registrations,
                COALESCE(guests.attendance, 0)::int + COALESCE(tickets.attendance, 0)::int AS attendance,
                COALESCE(bookings.booking_count, 0)::int AS bookings
         FROM events e
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS registrations,
                  COALESCE(SUM(g.attending_party_size) FILTER (WHERE g.rsvp_status = 'attending'), 0) AS attendance
           FROM event_guests g WHERE g.event_id = e.id AND g.deleted_at IS NULL
             AND $9::bigint IS NULL
         ) guests ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(tb.quantity), 0) AS registrations,
                  COALESCE(SUM(tb.quantity) FILTER (WHERE ta.checked_in_at IS NOT NULL), 0) AS attendance
           FROM event_ticket_bookings tb
           LEFT JOIN event_ticket_attendance ta ON ta.booking_id = tb.id
           WHERE tb.event_id = e.id AND tb.booking_status = 'confirmed'
             AND ($9::bigint IS NULL OR tb.customer_id = $9)
         ) tickets ON TRUE
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS booking_count FROM bookings b
           WHERE b.event_id = e.id
             AND ($7::text IS NULL OR b.status = $7)
             AND ($4::bigint IS NULL OR EXISTS (
               SELECT 1 FROM services filtered_service
               WHERE filtered_service.id = b.service_id AND filtered_service.category_id = $4))
             AND ($11::bigint IS NULL OR b.vendor_id = $11)
         ) bookings ON TRUE
         WHERE ${eventCondition}
         ORDER BY registrations DESC, attendance DESC, e.created_at DESC, e.id DESC
         LIMIT $12 OFFSET $13`,
        [...values, filters.pageSize, offset],
      );
      const categories = await queryReport(
        `SELECT e.event_type AS category, COUNT(*)::int AS events
         FROM events e WHERE ${eventCondition}
         GROUP BY e.event_type ORDER BY events DESC, category`,
        values,
      );
      const vendorPerformance = await queryReport(
        `SELECT vp.id, vp.business_name, COUNT(DISTINCT b.id)::int AS bookings,
                COUNT(DISTINCT b.id) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress', 'completed'))::int AS confirmed_bookings
         FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
         JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
         WHERE e.organizer_id = $1 AND e.archived_at IS NULL
           AND b.created_at >= $2::date AND b.created_at < ($3::date + INTERVAL '1 day')
           AND ($4::bigint IS NULL OR s.category_id = $4)
           AND ($5::text IS NULL OR e.event_type = $5)
           AND ($6::text IS NULL OR e.status = $6)
           AND ($7::text IS NULL OR b.status = $7)
           AND ($9::bigint IS NULL OR EXISTS (
             SELECT 1 FROM event_ticket_bookings customer_ticket
             WHERE customer_ticket.event_id = e.id AND customer_ticket.customer_id = $9))
           AND ($11::bigint IS NULL OR b.vendor_id = $11)
         GROUP BY vp.id, vp.business_name ORDER BY bookings DESC, vp.business_name`,
        values,
      );
      pagination = reportPagination(filters.page, filters.pageSize, numberValue(eventCount.rows[0]?.total));
      details = {
        rows: rows.rows.map((row) => ({
          id: Number(row.id),
          title: row.title,
          category: row.event_type,
          startDate: row.start_date,
          status: row.status,
          capacity: row.capacity === null ? null : numberValue(row.capacity),
          registrations: numberValue(row.registrations),
          attendance: numberValue(row.attendance),
          bookings: numberValue(row.bookings),
        })),
        categories: categories.rows.map((row) => ({ category: row.category, events: numberValue(row.events) })),
        vendorPerformance: vendorPerformance.rows.map((row) => ({
          id: Number(row.id),
          vendor: row.business_name,
          bookings: numberValue(row.bookings),
          confirmedBookings: numberValue(row.confirmed_bookings),
        })),
      };
    } else if (filters.section === 'services') {
      const count = await queryReport(
        `SELECT COUNT(*)::int AS total FROM services s
         JOIN vendor_profiles vp ON vp.id = s.vendor_id WHERE ${serviceCondition}`,
        values.slice(0, 4),
      );
      const rows = await queryReport(
        `SELECT s.id, s.title, sc.name AS category, s.status,
                COALESCE(performance.bookings, 0)::int AS bookings,
                COALESCE(performance.confirmed_bookings, 0)::int AS confirmed_bookings,
                COALESCE(amounts.by_currency, '[]'::json) AS amounts_by_currency
         FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
         LEFT JOIN service_categories sc ON sc.id = s.category_id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS bookings,
                  COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress', 'completed')) AS confirmed_bookings
           FROM bookings b
           LEFT JOIN events e ON e.id = b.event_id
           WHERE b.service_id = s.id
             AND b.created_at >= $2::date AND b.created_at < ($3::date + INTERVAL '1 day')
             AND ($7::text IS NULL OR b.status = $7)
             AND ($5::text IS NULL OR e.event_type = $5)
             AND ($6::text IS NULL OR e.status = $6)
             AND ($9::bigint IS NULL OR e.organizer_id = $9)
             AND ($11::bigint IS NULL OR b.vendor_id = $11)
         ) performance ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(json_agg(json_build_object(
             'currency', currency_totals.currency,
             'quotedValue', currency_totals.quoted_value,
             'revenue', currency_totals.revenue
           ) ORDER BY currency_totals.currency), '[]'::json) AS by_currency
           FROM (
             SELECT COALESCE(quoted.currency, paid.currency) AS currency,
                    COALESCE(quoted.quoted_value, 0)::numeric AS quoted_value,
                    COALESCE(paid.revenue, 0)::numeric AS revenue
             FROM (
               SELECT UPPER(COALESCE(NULLIF(BTRIM(b.currency), ''), 'ETB')) AS currency,
                      COALESCE(SUM(b.quoted_amount), 0) AS quoted_value
               FROM bookings b LEFT JOIN events e ON e.id = b.event_id
               WHERE b.service_id = s.id
                 AND b.created_at >= $2::date AND b.created_at < ($3::date + INTERVAL '1 day')
                 AND ($7::text IS NULL OR b.status = $7)
                 AND ($5::text IS NULL OR e.event_type = $5)
                 AND ($6::text IS NULL OR e.status = $6)
                 AND ($9::bigint IS NULL OR e.organizer_id = $9)
                 AND ($11::bigint IS NULL OR b.vendor_id = $11)
               GROUP BY 1
             ) quoted
             FULL OUTER JOIN (
               SELECT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                      COALESCE(SUM(p.amount - refunds.refunded), 0) AS revenue
               FROM payments p JOIN bookings b ON b.id = p.booking_id
               LEFT JOIN events e ON e.id = b.event_id
               LEFT JOIN LATERAL (
                 SELECT COALESCE(SUM(r.amount), 0) AS refunded
                 FROM refund_requests r WHERE r.payment_id = p.id AND r.status = 'succeeded'
               ) refunds ON TRUE
               WHERE b.service_id = s.id AND p.status IN ('paid', 'partially_refunded', 'refunded')
                 AND ($8::text IS NULL OR p.status = $8)
                 AND b.created_at >= $2::date AND b.created_at < ($3::date + INTERVAL '1 day')
                 AND ($7::text IS NULL OR b.status = $7)
                 AND ($5::text IS NULL OR e.event_type = $5)
                 AND ($6::text IS NULL OR e.status = $6)
                 AND ($9::bigint IS NULL OR e.organizer_id = $9)
                 AND ($11::bigint IS NULL OR b.vendor_id = $11)
               GROUP BY 1
             ) paid ON quoted.currency = paid.currency
           ) currency_totals
         ) amounts ON TRUE
         WHERE ${serviceCondition}
         ORDER BY bookings DESC, s.title
         LIMIT $12 OFFSET $13`,
        [...values, filters.pageSize, offset],
      );
      const availability = await queryReport(
        `SELECT va.status, COUNT(*)::int AS dates
         FROM vendor_availability va JOIN vendor_profiles vp ON vp.id = va.vendor_id
         WHERE vp.user_id = $1 AND va.available_date >= $2::date AND va.available_date <= $3::date
         GROUP BY va.status ORDER BY va.status`,
        values.slice(0, 3),
      );
      pagination = reportPagination(filters.page, filters.pageSize, numberValue(count.rows[0]?.total));
      details = {
        rows: rows.rows.map((row) => ({
          id: Number(row.id),
          service: row.title,
          category: row.category || 'Uncategorized',
          status: row.status,
          bookings: numberValue(row.bookings),
          confirmedBookings: numberValue(row.confirmed_bookings),
          amountsByCurrency: Array.isArray(row.amounts_by_currency) ? row.amounts_by_currency : [],
        })),
        availability: availability.rows.map((row) => ({ status: row.status, dates: numberValue(row.dates) })),
      };
    } else if (filters.section === 'bookings') {
      const [counts, count, rows, trends] = await Promise.all([
        queryReport(
          `SELECT b.status, COUNT(*)::int AS count
           FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
           WHERE ${bookingCondition} GROUP BY b.status ORDER BY b.status`,
          values,
        ),
        queryReport(
          `SELECT COUNT(*)::int AS total FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
           WHERE ${bookingCondition}`,
          values,
        ),
        queryReport(
          `SELECT b.id, b.status, b.created_at, b.quoted_amount, b.currency,
                  COALESCE(s.title, b.service_description) AS service, e.title AS event
           FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
           WHERE ${bookingCondition}
           ORDER BY b.created_at DESC, b.id DESC LIMIT $12 OFFSET $13`,
          [...values, filters.pageSize, offset],
        ),
        queryReport(
          `SELECT DATE_TRUNC('month', b.created_at)::date AS period, COUNT(*)::int AS bookings
           FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id LEFT JOIN services s ON s.id = b.service_id
           WHERE ${bookingCondition} GROUP BY period ORDER BY period`,
          values,
        ),
      ]);
      pagination = reportPagination(filters.page, filters.pageSize, numberValue(count.rows[0]?.total));
      details = {
        statusDistribution: counts.rows.map((row) => ({ status: row.status, count: numberValue(row.count) })),
        trend: trends.rows.map((row) => ({ period: row.period, bookings: numberValue(row.bookings) })),
        rows: rows.rows.map((row) => ({
          id: Number(row.id),
          status: row.status,
          createdAt: row.created_at,
          service: row.service,
          event: row.event,
          amount: numberValue(row.quoted_amount),
          currency: String(row.currency || 'ETB').trim(),
        })),
      };
    } else if (filters.section === 'customers') {
      const [growthResult, customerRows] = await Promise.all([
        queryReport(
          `${customerActivityCte},
           SELECT DATE_TRUNC('month', u.created_at)::date AS period,
                  COUNT(DISTINCT ca.customer_id)::int AS customers
           FROM customer_activity ca JOIN users u ON u.id = ca.customer_id
           WHERE u.created_at >= $2::date AND u.created_at < ($3::date + INTERVAL '1 day')
           GROUP BY period ORDER BY period`,
          values,
        ),
        queryReport(
          `${customerActivityCte}
           SELECT customer_id, COUNT(*)::int AS bookings,
                  MAX(created_at) AS last_activity
           FROM customer_activity
           GROUP BY customer_id ORDER BY bookings DESC, last_activity DESC
           LIMIT $12 OFFSET $13`,
          [...values, filters.pageSize, offset],
        ),
      ]);
      const total = numberValue(customerSummary.total);
      pagination = reportPagination(filters.page, filters.pageSize, total);
      details = {
        summary: {
          totalCustomers: total,
          newCustomers: numberValue(customerSummary.new_customers),
          activeCustomers: numberValue(customerSummary.active_customers),
          repeatCustomers: numberValue(customerSummary.repeat_customers),
        },
        growth: growthResult.rows.map((row) => ({ period: row.period, customers: numberValue(row.customers) })),
        rows: customerRows.rows.map((row) => ({
          label: `Customer #${row.customer_id}`,
          bookings: numberValue(row.bookings),
          lastBooking: row.last_activity,
        })),
      };
    } else if (filters.section === 'finance') {
      const [paymentStatusesResult, refundStatusesResult] = await Promise.all([
        queryReport(
          `SELECT p.status, UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency,
                  COUNT(*)::int AS count, COALESCE(SUM(p.amount), 0)::numeric AS amount
           FROM payments p JOIN bookings b ON b.id = p.booking_id
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           WHERE ${paymentCondition}
           GROUP BY 1, 2 ORDER BY 2, 1`,
          values,
        ),
        queryReport(
          `SELECT r.status, UPPER(COALESCE(NULLIF(BTRIM(r.currency), ''), 'ETB')) AS currency,
                  COUNT(*)::int AS count, COALESCE(SUM(r.amount), 0)::numeric AS amount
           FROM refund_requests r
           JOIN payments p ON p.id = r.payment_id
           JOIN bookings b ON b.id = p.booking_id
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           WHERE vp.user_id = $1 AND r.created_at >= $2::date
             AND r.created_at < ($3::date + INTERVAL '1 day')
             AND ($4::bigint IS NULL OR EXISTS (
               SELECT 1 FROM services filtered_service
               WHERE filtered_service.id = b.service_id AND filtered_service.category_id = $4))
             AND ($5::text IS NULL OR e.event_type = $5)
             AND ($6::text IS NULL OR e.status = $6)
             AND ($7::text IS NULL OR b.status = $7)
             AND ($8::text IS NULL OR p.status = $8)
             AND ($9::bigint IS NULL OR e.organizer_id = $9)
             AND ($11::bigint IS NULL OR b.vendor_id = $11)
           GROUP BY 1, 2 ORDER BY 2, 1`,
          values,
        ),
      ]);
      details = {
        byCurrency: finance,
        paymentStatuses: paymentStatusesResult.rows.map((row) => ({
          status: row.status,
          currency: row.currency,
          count: numberValue(row.count),
          amount: numberValue(row.amount),
        })),
        refundStatuses: refundStatusesResult.rows.map((row) => ({
          status: row.status,
          currency: row.currency,
          count: numberValue(row.count),
          amount: numberValue(row.amount),
        })),
        commissionsConfigured: false,
        payoutsConfigured: false,
      };
    } else if (filters.section === 'products') {
      const [count, rows, orderSummary, requestSummary] = await Promise.all([
        queryReport(
          `SELECT COUNT(*)::int AS total FROM products p
           JOIN vendor_profiles vp ON vp.id = p.vendor_id WHERE ${productCondition}`,
          values.slice(0, 10),
        ),
        queryReport(
          `SELECT p.id, p.name, p.status, sc.name AS category,
                  COALESCE(performance.orders, 0)::int AS orders,
                  COALESCE(performance.quantity, 0)::int AS quantity,
                  COALESCE(performance.revenue, 0)::numeric AS order_value
           FROM products p JOIN vendor_profiles vp ON vp.id = p.vendor_id
           LEFT JOIN service_categories sc ON sc.id = p.category_id
           LEFT JOIN LATERAL (
             SELECT COUNT(DISTINCT o.id) AS orders, COALESCE(SUM(oi.quantity), 0) AS quantity,
                    COALESCE(SUM(oi.subtotal), 0) AS revenue
             FROM product_order_items oi JOIN product_orders o ON o.id = oi.order_id
             JOIN products item_product ON item_product.id = oi.product_id
             WHERE oi.product_id = p.id AND o.created_at >= $2::date
               AND o.created_at < ($3::date + INTERVAL '1 day')
               AND ($4::bigint IS NULL OR item_product.category_id = $4)
               AND ($9::bigint IS NULL OR o.customer_id = $9)
           ) performance ON TRUE
           WHERE ${productCondition}
           ORDER BY orders DESC, p.name LIMIT $12 OFFSET $13`,
          [...values, filters.pageSize, offset],
        ),
        queryReport(
          `SELECT o.status, COUNT(DISTINCT o.id)::int AS count,
                  COALESCE(SUM(oi.subtotal), 0)::numeric AS order_value
           FROM product_orders o JOIN vendor_profiles vp ON vp.id = o.vendor_id
           JOIN product_order_items oi ON oi.order_id = o.id
           JOIN products p ON p.id = oi.product_id
           WHERE vp.user_id = $1 AND o.created_at >= $2::date
             AND o.created_at < ($3::date + INTERVAL '1 day')
             AND ($4::bigint IS NULL OR p.category_id = $4)
             AND ($10::bigint IS NULL OR oi.product_id = $10)
             AND ($10::bigint IS NULL OR EXISTS (
               SELECT 1 FROM product_order_items filtered_item WHERE filtered_item.order_id = o.id AND filtered_item.product_id = $10))
             AND ($9::bigint IS NULL OR o.customer_id = $9)
           GROUP BY o.status ORDER BY o.status`,
          values.slice(0, 10),
        ),
        queryReport(
          `SELECT r.status, COUNT(*)::int AS count
           FROM product_requests r JOIN vendor_profiles vp ON vp.id = r.vendor_id
           WHERE vp.user_id = $1 AND r.created_at >= $2::date
             AND r.created_at < ($3::date + INTERVAL '1 day')
             AND ($10::bigint IS NULL OR r.product_id = $10)
             AND ($9::bigint IS NULL OR r.customer_id = $9)
             AND ($4::bigint IS NULL OR EXISTS (
               SELECT 1 FROM products category_product
               WHERE category_product.id = r.product_id AND category_product.category_id = $4))
           GROUP BY r.status ORDER BY r.status`,
          values.slice(0, 10),
        ),
      ]);
      pagination = reportPagination(filters.page, filters.pageSize, numberValue(count.rows[0]?.total));
      details = {
        rows: rows.rows.map((row) => ({
          id: Number(row.id),
          product: row.name,
          category: row.category || 'Uncategorized',
          status: row.status,
          orders: numberValue(row.orders),
          quantity: numberValue(row.quantity),
          orderValue: numberValue(row.order_value),
        })),
        orderStatuses: orderSummary.rows.map((row) => ({
          status: row.status,
          count: numberValue(row.count),
          orderValue: numberValue(row.order_value),
        })),
        requestStatuses: requestSummary.rows.map((row) => ({ status: row.status, count: numberValue(row.count) })),
      };
    }

    return res.json({
      success: true,
      data: {
        section: filters.section,
        range: { from: filters.dateFrom, to: filters.dateTo },
        access,
        summary,
        filters: filterOptions,
        details,
        financeAvailability: {
          commissionsConfigured: false,
          payoutsConfigured: false,
        },
        pagination,
      },
    });
  }));

  return router;
}
