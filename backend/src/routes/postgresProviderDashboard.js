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

function providerDashboardAccess(req, res, next) {
  if (req.platformUser?.role !== 'provider') {
    return res.status(403).json({ error: 'Provider access is required.' });
  }
  req.user = req.platformUser;
  req.permissions = req.platformUser.permissions;
  return requirePermission('dashboard.view')(req, res, next);
}

function numberValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function mapDateRangeRows(rows, range) {
  const { labelStyle } = ranges[range];
  return rows.map((row) => ({
    period: row.period,
    label: new Intl.DateTimeFormat('en', { ...labelStyle, timeZone: 'UTC' }).format(new Date(row.period)),
    revenue: numberValue(row.revenue),
    bookings: numberValue(row.bookings),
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
    const [statsResult, revenueResult, statusesResult, requestsResult, eventsResult, reviewsResult, activityResult] =
      await Promise.all([
        normalizedDatabase.query(
          `SELECT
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
             ), 0)::numeric(3, 2) AS average_rating`,
          [userId, currency],
        ),
        normalizedDatabase.query(
          `WITH booking_series AS (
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
           SELECT COALESCE(booking_series.period, revenue_series.period) AS period,
                  COALESCE(revenue_series.revenue, 0)::numeric(14, 2) AS revenue,
                  COALESCE(booking_series.bookings, 0)::integer AS bookings
           FROM booking_series
           FULL OUTER JOIN revenue_series USING (period)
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
          `SELECT e.id, e.title, e.start_date, e.city, e.venue, e.status
           FROM events e
           WHERE e.organizer_id = $1 AND e.start_date >= NOW()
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
      ]);

    const stats = statsResult.rows[0] || {};
    return res.json({
      success: true,
      data: {
        currency,
        stats: {
          totalBookings: numberValue(stats.total_bookings),
          pendingRequests: numberValue(stats.pending_requests),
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
      },
    });
  }));

  return router;
}
