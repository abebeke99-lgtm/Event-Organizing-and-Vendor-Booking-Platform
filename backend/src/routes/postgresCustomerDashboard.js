import { Router } from 'express';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';
import { requirePlatformRole } from '../middleware/requirePlatformUser.js';

function mapEvent(row) {
  return {
    id: Number(row.id),
    title: row.title,
    startDate: row.start_date,
    location: [row.venue, row.city].filter(Boolean).join(', '),
    status: row.status,
    imageUrl: row.cover_image_url || null,
  };
}

function mapActivity(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description || '',
    createdAt: row.created_at,
    amount: row.amount === null ? null : Number(row.amount),
    currency: row.currency || null,
  };
}

function mapRecommendation(row) {
  const serviceId = Number(row.id);
  const vendorId = Number(row.vendor_id);
  const imageUrl = row.media_id
    ? row.media_service_id === null
      ? `/api/platform/vendors/${vendorId}/media/${Number(row.media_id)}`
      : `/api/platform/services/${serviceId}/media/${Number(row.media_id)}`
    : null;
  return {
    id: serviceId,
    title: row.title,
    vendorName: row.business_name,
    category: row.category || null,
    location: row.city || null,
    imageUrl,
  };
}

function mapAnnouncement(row) {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.summary || row.description,
    category: row.category,
    imageUrl: row.image_url || null,
    isFeatured: Boolean(row.is_featured),
    publishedAt: row.published_at,
  };
}

export function createPostgresCustomerDashboardRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();

  router.get('/overview', requirePlatformRole('customer'), (req, res, next) => {
    req.user = req.platformUser;
    req.permissions = req.platformUser.permissions;
    next();
  }, requirePermission('dashboard.view'), asyncHandler(async (req, res) => {
    const userId = req.user.id;
    const [statsResult, eventsResult, activityResult, recommendationsResult, announcementsResult] = await Promise.all([
      normalizedDatabase.query(
        `SELECT
           (SELECT COUNT(*)::integer FROM events e
            WHERE e.organizer_id = $1 AND e.start_date >= NOW() AND e.status <> 'cancelled') AS upcoming_events,
           (SELECT COUNT(*)::integer FROM bookings b
            JOIN events e ON e.id = b.event_id
            WHERE e.organizer_id = $1
              AND b.status IN ('requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress')) AS active_bookings,
           COALESCE((
             SELECT json_agg(json_build_object('amount', payment_totals.amount, 'currency', payment_totals.currency)
                             ORDER BY payment_totals.currency)
             FROM (
               SELECT p.currency, SUM(p.amount)::numeric(14, 2) AS amount
               FROM payments p
               JOIN bookings b ON b.id = p.booking_id
               JOIN events e ON e.id = b.event_id
               WHERE e.organizer_id = $1 AND p.status IN ('pending', 'authorized')
               GROUP BY p.currency
             ) payment_totals
           ), '[]'::json) AS pending_payments,
           (
             (SELECT COUNT(*) FROM favorites f WHERE f.user_id = $1)
             + (SELECT COUNT(*) FROM customer_service_favorites sf WHERE sf.user_id = $1)
           )::integer AS saved_items`,
        [userId],
      ),
      normalizedDatabase.query(
        `SELECT e.id, e.title, e.start_date, e.venue, e.city, e.status, e.cover_image_url
         FROM events e
         WHERE e.organizer_id = $1 AND e.start_date >= NOW() AND e.status <> 'cancelled'
         ORDER BY e.start_date ASC, e.id ASC
         LIMIT 5`,
        [userId],
      ),
      normalizedDatabase.query(
        `SELECT activity.id, activity.type, activity.title, activity.description,
                activity.created_at, activity.amount, activity.currency
         FROM (
           SELECT 'booking-' || b.id::text AS id, 'booking'::text AS type,
                  'Booking ' || INITCAP(REPLACE(b.status, '_', ' ')) AS title,
                  e.title AS description, b.created_at, NULL::numeric AS amount, NULL::text AS currency
           FROM bookings b
           JOIN events e ON e.id = b.event_id
           WHERE e.organizer_id = $1
           UNION ALL
           SELECT 'payment-' || p.id::text AS id, 'payment'::text AS type,
                  'Payment ' || INITCAP(REPLACE(p.status, '_', ' ')) AS title,
                  e.title AS description, p.created_at, p.amount, p.currency::text AS currency
           FROM payments p
           JOIN bookings b ON b.id = p.booking_id
           JOIN events e ON e.id = b.event_id
           WHERE e.organizer_id = $1
           UNION ALL
           SELECT 'message-' || m.id::text AS id, 'message'::text AS type,
                  COALESCE(NULLIF(BTRIM(m.subject), ''), 'New message') AS title,
                  LEFT(m.body, 180) AS description, m.created_at, NULL::numeric AS amount, NULL::text AS currency
           FROM messages m
           WHERE m.sender_id = $1 OR m.recipient_id = $1
         ) activity
         ORDER BY activity.created_at DESC, activity.id DESC
         LIMIT 8`,
        [userId],
      ),
      normalizedDatabase.query(
        `SELECT s.id, s.title, vp.id AS vendor_id, vp.business_name, vp.city,
                sc.name AS category, media.id AS media_id, media.service_id AS media_service_id
         FROM services s
         JOIN vendor_profiles vp ON vp.id = s.vendor_id
         JOIN users vendor_user ON vendor_user.id = vp.user_id AND vendor_user.status = 'active'
         LEFT JOIN service_categories sc ON sc.id = s.category_id
         LEFT JOIN LATERAL (
           SELECT vm.id, vm.service_id
           FROM vendor_media vm
           WHERE (vm.service_id = s.id AND vm.media_type = 'service')
              OR (vm.vendor_id = vp.id AND vm.service_id IS NULL AND vm.media_type = 'cover')
           ORDER BY CASE WHEN vm.service_id = s.id THEN 0 ELSE 1 END, vm.created_at DESC
           LIMIT 1
         ) media ON TRUE
         WHERE s.status = 'active' AND vp.verification_status = 'verified'
           AND NOT EXISTS (
             SELECT 1 FROM customer_service_favorites saved
             WHERE saved.user_id = $1 AND saved.service_id = s.id
           )
         ORDER BY vp.is_featured DESC, s.created_at DESC, s.id DESC
         LIMIT 4`,
        [userId],
      ),
      normalizedDatabase.query(
        `SELECT p.id, p.title, p.description, p.summary, p.category, p.image_url,
                p.is_featured, p.published_at
         FROM posts p
         WHERE p.status = 'published' AND p.published_at IS NOT NULL AND p.published_at <= NOW()
           AND (
             p.is_featured = TRUE OR p.author_id IS NULL OR EXISTS (
               SELECT 1
               FROM user_roles author_role
               JOIN roles author_role_type ON author_role_type.id = author_role.role_id
               WHERE author_role.user_id = p.author_id
                 AND (author_role_type.is_admin = TRUE OR author_role_type.is_super_admin = TRUE
                   OR LOWER(TRIM(author_role_type.main_role)) = 'admin'
                   OR LOWER(TRIM(author_role_type.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
             )
           )
         ORDER BY p.published_at DESC, p.is_featured DESC, p.id DESC
         LIMIT 4`,
        [],
      ),
    ]);

    const stats = statsResult.rows[0] || {};
    const pendingPayments = Array.isArray(stats.pending_payments) ? stats.pending_payments : [];

    return res.json({
      success: true,
      data: {
        stats: {
          upcomingEvents: Number(stats.upcoming_events || 0),
          activeBookings: Number(stats.active_bookings || 0),
          pendingPayments: pendingPayments.map((payment) => ({
            amount: Number(payment.amount || 0),
            currency: payment.currency || 'ETB',
          })),
          savedItems: Number(stats.saved_items || 0),
        },
        upcomingEvents: eventsResult.rows.map(mapEvent),
        activity: activityResult.rows.map(mapActivity),
        recommendations: recommendationsResult.rows.map(mapRecommendation),
        announcements: announcementsResult.rows.map(mapAnnouncement),
      },
    });
  }));

  return router;
}
