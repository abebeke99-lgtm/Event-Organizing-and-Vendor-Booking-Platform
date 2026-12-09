import express, { Router } from 'express';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';
import { requirePermission } from '../middleware/rbac.js';
import { hashToken } from '../lib/security.js';
import { notifyAdminEvent } from '../lib/adminNotificationService.js';
import { phoneSchema } from '../lib/accountValidation.js';
import {
  loadSystemSettings,
  SYSTEM_PASSWORD_POLICY_KEYS,
  validateSystemPassword,
} from '../lib/systemSettings.js';
import { MAX_PROFILE_PHOTO_BYTES, validateProfilePhoto } from '../lib/profilePhoto.js';
import { createR2ObjectKey, sha256Hex } from '../lib/r2Storage.js';
import {
  MAX_VENDOR_VERIFICATION_DOCUMENT_BYTES,
  sanitizeVendorDocumentName,
  validateVendorVerificationDocument,
  VENDOR_VERIFICATION_DOCUMENT_TYPES,
} from '../lib/vendorVerificationDocuments.js';

const verificationUpload = express.raw({
  type: [...VENDOR_VERIFICATION_DOCUMENT_TYPES],
  limit: MAX_VENDOR_VERIFICATION_DOCUMENT_BYTES,
});
const mediaUpload = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: MAX_PROFILE_PHOTO_BYTES,
});

const profilePatchSchema = z.object({
  businessName: z.string().trim().min(2).max(160).optional(),
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  city: z.string().trim().max(120).optional(),
  address: z.string().trim().max(255).nullable().optional(),
  description: z.string().trim().max(10000).optional(),
  phone: phoneSchema.nullable().optional(),
  serviceAreas: z.array(z.string().trim().min(1).max(120)).max(30).optional(),
  operatingHours: z.record(z.string(), z.string().trim().max(80)).optional(),
  website: z.string().trim().url().max(255).nullable().optional(),
  notificationPreferences: z.record(z.string(), z.boolean()).optional(),
  bookingPreferences: z.record(z.string(), z.boolean()).optional(),
}).strict();
const profileCreateSchema = profilePatchSchema.extend({
  businessName: z.string().trim().min(2).max(160),
  categoryId: z.coerce.number().int().positive(),
  description: z.string().trim().min(1).max(10000),
}).strict();
const validPrice = z.number().finite().min(0).max(9999999999.99)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, 'Prices may have at most two decimal places.');
const serviceSchema = z.object({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(10000).optional().default(''),
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  price: validPrice.nullable().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
  status: z.enum(['draft', 'active']).optional().default('draft'),
}).strict();
const customerDateSchema = z.union([
  z.literal(''),
  z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }, 'Enter a valid calendar date.'),
]);
const customerQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(''),
  segment: z.enum(['all', 'repeat', 'new']).optional().default('all'),
  lastBooking: z.enum(['all', '30', '90']).optional().default('all'),
  status: z.enum(['all', 'active', 'pending', 'suspended']).optional().default('all'),
  verification: z.enum(['all', 'verified', 'unverified']).optional().default('all'),
  registeredFrom: customerDateSchema.optional().default(''),
  registeredTo: customerDateSchema.optional().default(''),
  sort: z.enum(['name', 'spend', 'last_booking', 'newest', 'oldest']).optional().default('name'),
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(5),
}).strict().superRefine((query, context) => {
  if (query.registeredFrom && query.registeredTo && query.registeredFrom > query.registeredTo) {
    context.addIssue({
      code: 'custom',
      path: ['registeredTo'],
      message: 'The end date must not be earlier than the start date.',
    });
  }
});
const customerBookingsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(10),
}).strict();
const customerRollupCte = `
  WITH customer_bookings AS (
    SELECT e.organizer_id AS customer_id,
           COUNT(DISTINCT b.id)::integer AS total_bookings,
           COUNT(DISTINCT b.id) FILTER (
             WHERE b.status NOT IN ('cancelled', 'rejected')
           )::integer AS active_bookings,
           COALESCE(SUM(b.quoted_amount) FILTER (
             WHERE b.status NOT IN ('cancelled', 'rejected')
           ), 0)::numeric AS total_spend,
           MIN(b.created_at) AS first_booking,
           MAX(b.created_at) AS last_booking,
           COUNT(DISTINCT b.currency) FILTER (
             WHERE b.status NOT IN ('cancelled', 'rejected')
           )::integer AS currency_count,
           (ARRAY_AGG(b.currency ORDER BY b.created_at DESC) FILTER (
             WHERE b.status NOT IN ('cancelled', 'rejected')
           ))[1] AS currency
    FROM bookings b
    JOIN events e ON e.id = b.event_id
    WHERE b.vendor_id = $1
    GROUP BY e.organizer_id
  ),
  customer_ratings AS (
    SELECT e.organizer_id AS customer_id,
           ROUND(AVG(r.rating)::numeric, 1) AS average_rating,
           COUNT(r.id)::integer AS rating_count
    FROM bookings b
    JOIN events e ON e.id = b.event_id
    JOIN reviews r ON r.booking_id = b.id AND r.status = 'published'
    WHERE b.vendor_id = $1 AND b.status NOT IN ('cancelled', 'rejected')
    GROUP BY e.organizer_id
  )
`;
const customerFilterSql = `
  WHERE ($2 = '' OR COALESCE(u.full_name, '') ILIKE '%' || $2 || '%'
                  OR COALESCE(u.email, '') ILIKE '%' || $2 || '%'
                  OR COALESCE(u.phone, '') ILIKE '%' || $2 || '%')
    AND ($3 = 'all'
         OR ($3 = 'repeat' AND cb.total_bookings > 1)
         OR ($3 = 'new' AND u.created_at >= date_trunc('month', CURRENT_TIMESTAMP)))
    AND ($4 = 'all'
         OR cb.last_booking >= CURRENT_TIMESTAMP
            - (NULLIF($4, 'all')::integer * INTERVAL '1 day'))
    AND ($5 = 'all' OR u.status = $5)
    AND ($6 = 'all'
         OR ($6 = 'verified' AND u.email_verified = TRUE)
         OR ($6 = 'unverified' AND u.email_verified = FALSE))
    AND ($7 = '' OR u.created_at >= $7::date)
    AND ($8 = '' OR u.created_at < ($8::date + INTERVAL '1 day'))
`;
const customerSortSql = Object.freeze({
  name: 'LOWER(COALESCE(u.full_name, \'\')), u.id',
  spend: 'cb.total_spend DESC, LOWER(COALESCE(u.full_name, \'\')), u.id',
  last_booking: 'cb.last_booking DESC, LOWER(COALESCE(u.full_name, \'\')), u.id',
  newest: 'u.created_at DESC, u.id DESC',
  oldest: 'u.created_at ASC, u.id ASC',
});
const packageSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(''),
  price: validPrice,
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
  includedFeatures: z.array(z.string().trim().min(1).max(160)).max(30).optional().default([]),
  minimumBooking: z.coerce.number().int().min(1).max(100000).optional().default(1),
  extras: z.array(z.object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).optional().default(''),
    price: validPrice,
  }).strict()).max(30).optional().default([]),
  isActive: z.boolean().optional().default(true),
}).strict();

const statusLabels = {
  requested: 'Pending',
  under_review: 'Under Review',
  quoted: 'Quoted',
  accepted: 'Accepted',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  completed: 'Completed',
  draft: 'Draft',
  active: 'Published',
  archived: 'Inactive',
};
const labelStatus = (value) => statusLabels[value] || value;
const parseId = (value) => z.coerce.number().int().positive().safeParse(value);
const respond = (res, data) => res.json({ success: true, data });

function wrapAsyncRoutes(router) {
  for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const register = router[method].bind(router);
    router[method] = (path, ...handlers) => register(
      path,
      ...handlers.map((handler) => asyncHandler(handler)),
    );
  }
}

function validationError(res, error) {
  return res.status(400).json({
    error: 'Invalid request data.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

async function loadVendor(database, userId) {
  const result = await database.query(
    `SELECT vp.id, vp.user_id, vp.business_name, vp.category_id, vp.city, vp.address,
            vp.service_areas, vp.operating_hours, vp.website, vp.notification_preferences,
            vp.booking_preferences, vp.description, vp.verification_status,
            vp.verification_reason, vp.verified_at, vp.created_at,
            sc.name AS category_name, u.full_name, u.email, u.phone, u.status
     FROM vendor_profiles vp
     JOIN users u ON u.id = vp.user_id
     LEFT JOIN service_categories sc ON sc.id = vp.category_id
     WHERE vp.user_id = $1 LIMIT 1`,
    [userId],
  );
  return result.rows[0] || null;
}

function profileResponse(vendor) {
  return {
    businessName: vendor.business_name,
    categoryId: vendor.category_id === null ? null : Number(vendor.category_id),
    logo: null,
    businessType: vendor.category_name || 'Event services',
    serviceLocation: vendor.city || 'Not set',
    phone: vendor.phone || null,
    email: vendor.email,
    serviceAreas: vendor.service_areas || (vendor.city ? [vendor.city] : []),
    yearsOfExperience: null,
    hours: vendor.operating_hours || {},
    website: vendor.website || null,
    verificationStatus: vendor.verification_status,
    description: vendor.description || '',
    address: vendor.address || '',
    notificationPreferences: vendor.notification_preferences || {},
    bookingPreferences: vendor.booking_preferences || {},
  };
}

async function writeAudit(database, req, { actorId, action, entityType, entityId, details }) {
  await database.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
    [actorId, action, entityType, String(entityId), JSON.stringify(details || {}), req.ip || null],
  );
}

async function notify(database, { userId, title, message, type, relatedType, relatedId, actorId }) {
  if (!userId || Number(userId) === Number(actorId)) return;
  const result = await database.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, title, message, type, relatedType, String(relatedId), `vendor:${type}:${relatedId}:${actorId}:${Date.now()}`],
  );
  if (result.rows[0]) {
    await database.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [result.rows[0].id, actorId, JSON.stringify({ source: type, channel: 'in_app' })],
    );
  }
}

function registerProviderCustomerRoutes(router, database) {
  router.get('/customers', requirePermission('bookings.view_own'), async (req, res) => {
    const parsed = customerQuerySchema.safeParse(req.query || {});
    if (!parsed.success) return validationError(res, parsed.error);
    const { q, segment, lastBooking, status, verification, registeredFrom, registeredTo, sort, pageSize } = parsed.data;
    const summaryResult = await database.query(
      `${customerRollupCte}
       SELECT COUNT(*)::integer AS total_customers,
              COUNT(*) FILTER (
                WHERE u.created_at >= date_trunc('month', CURRENT_TIMESTAMP)
              )::integer AS new_customers,
              COUNT(*) FILTER (WHERE u.status = 'active')::integer AS active_customers,
              COUNT(*) FILTER (WHERE u.email_verified = FALSE)::integer AS pending_verification,
              COALESCE(SUM(cb.total_bookings), 0)::integer AS total_bookings,
              COUNT(*) FILTER (WHERE total_bookings > 1)::integer AS repeat_customers,
              CASE
                WHEN COUNT(*) FILTER (WHERE cb.currency_count > 1) > 0
                  OR COUNT(DISTINCT cb.currency) > 1 THEN NULL
                ELSE ROUND(AVG(cb.total_spend) FILTER (WHERE cb.currency_count = 1)::numeric, 2)
              END AS average_spend,
              CASE WHEN COUNT(DISTINCT cb.currency) = 1
                         AND COUNT(*) FILTER (WHERE cb.currency_count > 1) = 0
                   THEN MIN(cb.currency)
                   ELSE NULL
              END AS currency
       FROM customer_bookings cb
       JOIN users u ON u.id = cb.customer_id`,
      [req.vendor.id],
    );
    const [growthResult, activityResult] = await Promise.all([
      database.query(
        `${customerRollupCte},
         months AS (
           SELECT date_trunc('month', CURRENT_TIMESTAMP) - (month_offset * INTERVAL '1 month') AS month_start
           FROM generate_series(0, 11) AS month_series(month_offset)
         ),
         customer_growth AS (
           SELECT date_trunc('month', u.created_at) AS month_start,
                  COUNT(*)::integer AS customers
           FROM customer_bookings cb
           JOIN users u ON u.id = cb.customer_id
           WHERE u.created_at >= date_trunc('month', CURRENT_TIMESTAMP) - INTERVAL '11 months'
             AND u.created_at < date_trunc('month', CURRENT_TIMESTAMP) + INTERVAL '1 month'
           GROUP BY date_trunc('month', u.created_at)
         )
         SELECT to_char(months.month_start, 'YYYY-MM') AS month,
                COALESCE(customer_growth.customers, 0)::integer AS customers
         FROM months
         LEFT JOIN customer_growth USING (month_start)
         ORDER BY months.month_start`,
        [req.vendor.id],
      ),
      database.query(
        `SELECT b.id, e.title AS event_title, b.service_description,
                b.status, b.created_at, u.full_name AS customer_name
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN users u ON u.id = e.organizer_id
         WHERE b.vendor_id = $1
         ORDER BY b.created_at DESC, b.id DESC
         LIMIT 6`,
        [req.vendor.id],
      ),
    ]);
    const filterValues = [req.vendor.id, q, segment, lastBooking, status, verification, registeredFrom, registeredTo];
    const countResult = await database.query(
      `${customerRollupCte}
       SELECT COUNT(*)::integer AS total
       FROM customer_bookings cb
       JOIN users u ON u.id = cb.customer_id
       ${customerFilterSql}`,
      filterValues,
    );
    const total = Number(countResult.rows[0]?.total || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(parsed.data.page, totalPages);
    const rowsResult = await database.query(
      `${customerRollupCte}
       SELECT u.id, u.full_name, u.email, u.phone, u.city, u.status, u.email_verified,
              u.created_at, COALESCE(u.profile_photo_url, u.avatar_url) AS profile_photo_url,
              cb.total_bookings, cb.active_bookings, cb.total_spend, cb.currency_count, cb.currency,
              cb.last_booking,
              COALESCE(cr.average_rating, 0) AS average_rating,
              COALESCE(cr.rating_count, 0) AS rating_count
       FROM customer_bookings cb
       JOIN users u ON u.id = cb.customer_id
       LEFT JOIN customer_ratings cr ON cr.customer_id = cb.customer_id
       ${customerFilterSql}
       ORDER BY ${customerSortSql[sort]}
       LIMIT $9 OFFSET $10`,
      [...filterValues, pageSize, (page - 1) * pageSize],
    );
    const summary = summaryResult.rows[0] || {};
    return respond(res, {
      customers: rowsResult.rows.map((row) => ({
        id: Number(row.id),
        name: row.full_name || '',
        email: row.email || '',
        phone: row.phone || '',
        city: row.city || '',
        status: row.status || 'pending',
        emailVerified: row.email_verified === true,
        registeredAt: row.created_at,
        profilePhotoUrl: row.profile_photo_url || null,
        totalBookings: Number(row.total_bookings || 0),
        activeBookings: Number(row.active_bookings || 0),
        totalSpend: Number(row.currency_count) === 1 ? Number(row.total_spend || 0) : null,
        currency: Number(row.currency_count) === 1 ? String(row.currency || '').trim() : null,
        lastBooking: row.last_booking,
        averageRating: Number(row.average_rating || 0),
        ratingCount: Number(row.rating_count || 0),
      })),
      summary: {
        totalCustomers: Number(summary.total_customers || 0),
        activeCustomers: Number(summary.active_customers || 0),
        newCustomers: Number(summary.new_customers || 0),
        pendingVerification: Number(summary.pending_verification || 0),
        totalBookings: Number(summary.total_bookings || 0),
        repeatCustomers: Number(summary.repeat_customers || 0),
        averageSpend: summary.average_spend === null || summary.average_spend === undefined
          ? null
          : Number(summary.average_spend),
        currency: summary.currency ? String(summary.currency).trim() : null,
      },
      growth: growthResult.rows.map((row) => ({
        month: row.month,
        customers: Number(row.customers || 0),
      })),
      recentActivities: activityResult.rows.map((row) => ({
        bookingId: Number(row.id),
        customer: row.customer_name || '',
        event: row.event_title || '',
        service: row.service_description || '',
        status: labelStatus(row.status),
        createdAt: row.created_at,
      })),
      pagination: { page, pageSize, total, totalPages },
    });
  });

  router.get('/customers/:customerId', requirePermission('bookings.view_own'), async (req, res) => {
    const customerId = parseId(req.params.customerId);
    if (!customerId.success) return res.status(400).json({ error: 'Customer ID is invalid.' });
    const parsedBookingQuery = customerBookingsQuerySchema.safeParse(req.query || {});
    if (!parsedBookingQuery.success) return validationError(res, parsedBookingQuery.error);
    const customerResult = await database.query(
      `${customerRollupCte}
       SELECT u.id, u.full_name, u.email, u.phone, u.city, u.status, u.email_verified,
              u.created_at, COALESCE(u.profile_photo_url, u.avatar_url) AS profile_photo_url,
              cb.total_bookings, cb.active_bookings, cb.total_spend, cb.currency_count, cb.currency,
              cb.last_booking,
              COALESCE(cr.average_rating, 0) AS average_rating,
              COALESCE(cr.rating_count, 0) AS rating_count
       FROM customer_bookings cb
       JOIN users u ON u.id = cb.customer_id
       LEFT JOIN customer_ratings cr ON cr.customer_id = cb.customer_id
       WHERE cb.customer_id = $2`,
      [req.vendor.id, customerId.data],
    );
    const row = customerResult.rows[0];
    if (!row) return res.status(404).json({ error: 'Customer not found.' });
    const [bookingCountResult, notesResult] = await Promise.all([
      database.query(
        `SELECT COUNT(*)::integer AS total
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         WHERE b.vendor_id = $1 AND e.organizer_id = $2`,
        [req.vendor.id, customerId.data],
      ),
      database.query(
        `SELECT n.id, n.note, n.created_at, u.full_name AS author_name
         FROM vendor_customer_notes n
         LEFT JOIN users u ON u.id = n.author_id
         WHERE n.vendor_id = $1 AND n.customer_id = $2
         ORDER BY n.created_at DESC, n.id DESC`,
        [req.vendor.id, customerId.data],
      ),
    ]);
    const bookingTotal = Number(bookingCountResult.rows[0]?.total || 0);
    const bookingTotalPages = Math.max(1, Math.ceil(bookingTotal / parsedBookingQuery.data.pageSize));
    const bookingPage = Math.min(parsedBookingQuery.data.page, bookingTotalPages);
    const bookingsResult = await database.query(
      `SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.status,
              b.created_at, e.title AS event_title, e.start_date
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND e.organizer_id = $2
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT $3 OFFSET $4`,
      [req.vendor.id, customerId.data, parsedBookingQuery.data.pageSize,
        (bookingPage - 1) * parsedBookingQuery.data.pageSize],
    );
    return respond(res, {
      customer: {
        id: Number(row.id),
        name: row.full_name || '',
        email: row.email || '',
        phone: row.phone || '',
        city: row.city || '',
        status: row.status || 'pending',
        emailVerified: row.email_verified === true,
        registeredAt: row.created_at,
        profilePhotoUrl: row.profile_photo_url || null,
        totalBookings: Number(row.total_bookings || 0),
        activeBookings: Number(row.active_bookings || 0),
        totalSpend: Number(row.currency_count) === 1 ? Number(row.total_spend || 0) : null,
        currency: Number(row.currency_count) === 1 ? String(row.currency || '').trim() : null,
        lastBooking: row.last_booking,
        averageRating: Number(row.average_rating || 0),
        ratingCount: Number(row.rating_count || 0),
      },
      bookings: bookingsResult.rows.map((booking) => ({
        id: Number(booking.id),
        event: booking.event_title || '',
        service: booking.service_description || '',
        status: labelStatus(booking.status),
        amount: Number(booking.quoted_amount || 0),
        currency: String(booking.currency || '').trim(),
        date: booking.start_date || booking.created_at,
      })),
      bookingsPagination: {
        page: bookingPage,
        pageSize: parsedBookingQuery.data.pageSize,
        total: bookingTotal,
        totalPages: bookingTotalPages,
      },
      notes: notesResult.rows.map((note) => ({
        id: Number(note.id),
        note: note.note,
        author: note.author_name || 'Provider',
        createdAt: note.created_at,
      })),
    });
  });

  router.get('/customers/:customerId/payments', requirePermission('payments.view_own'), async (req, res) => {
    const customerId = parseId(req.params.customerId);
    if (!customerId.success) return res.status(400).json({ error: 'Customer ID is invalid.' });
    const parsedPaymentQuery = customerBookingsQuerySchema.safeParse(req.query || {});
    if (!parsedPaymentQuery.success) return validationError(res, parsedPaymentQuery.error);
    const customer = await database.query(
      `SELECT 1 FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND e.organizer_id = $2
       LIMIT 1`,
      [req.vendor.id, customerId.data],
    );
    if (!customer.rows.length) return res.status(404).json({ error: 'Customer not found.' });
    const summaryResult = await database.query(
      `SELECT p.status, p.currency, COUNT(*)::integer AS transaction_count,
              COALESCE(SUM(p.amount), 0)::numeric AS amount
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND e.organizer_id = $2
       GROUP BY p.status, p.currency
       ORDER BY p.currency, p.status`,
      [req.vendor.id, customerId.data],
    );
    const totalPayments = summaryResult.rows.reduce(
      (total, row) => total + Number(row.transaction_count || 0),
      0,
    );
    const pageSize = parsedPaymentQuery.data.pageSize;
    const totalPages = Math.max(1, Math.ceil(totalPayments / pageSize));
    const page = Math.min(parsedPaymentQuery.data.page, totalPages);
    const transactionsResult = await database.query(
      `SELECT p.id, p.booking_id, p.amount, p.currency, p.status, p.created_at,
              b.service_description, e.title AS event_title
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND e.organizer_id = $2
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $3 OFFSET $4`,
      [req.vendor.id, customerId.data, pageSize, (page - 1) * pageSize],
    );
    const summary = {
      totalPayments,
      successfulPayments: 0,
      pendingPayments: 0,
      failedPayments: 0,
      refundedPayments: 0,
      totalsByCurrency: new Map(),
    };
    for (const row of summaryResult.rows) {
      const count = Number(row.transaction_count || 0);
      const amount = Number(row.amount || 0);
      const currency = String(row.currency || '').trim();
      const currencySummary = summary.totalsByCurrency.get(currency) || {
        currency,
        total: 0,
        successful: 0,
        pending: 0,
        failed: 0,
        refunded: 0,
      };
      currencySummary.total += amount;
      if (row.status === 'paid') {
        summary.successfulPayments += count;
        currencySummary.successful += amount;
      } else if (['pending', 'authorized', 'refund_pending'].includes(row.status)) {
        summary.pendingPayments += count;
        currencySummary.pending += amount;
      } else if (row.status === 'failed') {
        summary.failedPayments += count;
        currencySummary.failed += amount;
      } else if (row.status === 'refunded') {
        summary.refundedPayments += count;
        currencySummary.refunded += amount;
      }
      summary.totalsByCurrency.set(currency, currencySummary);
    }
    return respond(res, {
      summary: {
        totalPayments: summary.totalPayments,
        successfulPayments: summary.successfulPayments,
        pendingPayments: summary.pendingPayments,
        failedPayments: summary.failedPayments,
        refundedPayments: summary.refundedPayments,
        totalsByCurrency: Array.from(summary.totalsByCurrency.values()),
      },
      pagination: { page, pageSize, total: totalPayments, totalPages },
      transactions: transactionsResult.rows.map((row) => ({
        id: Number(row.id),
        bookingId: Number(row.booking_id),
        event: row.event_title || '',
        service: row.service_description || '',
        date: row.created_at,
        amount: Number(row.amount || 0),
        currency: String(row.currency || '').trim(),
        status: labelStatus(row.status),
      })),
    });
  });

  router.post('/customers/:customerId/notes', requirePermission('bookings.view_own'), async (req, res) => {
    const customerId = parseId(req.params.customerId);
    const parsed = z.object({ note: z.string().trim().min(1).max(2000) }).strict().safeParse(req.body || {});
    if (!customerId.success) return res.status(400).json({ error: 'Customer ID is invalid.' });
    if (!parsed.success) return validationError(res, parsed.error);
    const customer = await database.query(
      `SELECT 1 FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND e.organizer_id = $2
         AND b.status NOT IN ('cancelled', 'rejected')
       LIMIT 1`,
      [req.vendor.id, customerId.data],
    );
    if (!customer.rows.length) return res.status(404).json({ error: 'Customer not found.' });
    const note = await database.inTransaction(async (tx) => {
      const saved = await tx.query(
        `INSERT INTO vendor_customer_notes (vendor_id, customer_id, author_id, note)
         VALUES ($1, $2, $3, $4)
         RETURNING id, note, created_at`,
        [req.vendor.id, customerId.data, req.platformUser.id, parsed.data.note],
      );
      await writeAudit(tx, req, {
        actorId: req.platformUser.id,
        action: 'vendor.customer_note_created',
        entityType: 'vendor_customer_note',
        entityId: saved.rows[0].id,
        details: { customerId: customerId.data },
      });
      return saved.rows[0];
    });
    return res.status(201).json({ data: {
      id: Number(note.id),
      note: note.note,
      author: req.platformUser.full_name || 'Provider',
      createdAt: note.created_at,
    } });
  });

  router.delete('/customers/:customerId/notes/:noteId', requirePermission('bookings.view_own'), async (req, res) => {
    const customerId = parseId(req.params.customerId);
    const noteId = parseId(req.params.noteId);
    if (!customerId.success || !noteId.success) {
      return res.status(400).json({ error: 'Customer and note IDs must be valid.' });
    }
    const deleted = await database.inTransaction(async (tx) => {
      const note = await tx.query(
        `DELETE FROM vendor_customer_notes
         WHERE id = $1 AND vendor_id = $2 AND customer_id = $3
         RETURNING id`,
        [noteId.data, req.vendor.id, customerId.data],
      );
      if (!note.rows.length) return false;
      await writeAudit(tx, req, {
        actorId: req.platformUser.id,
        action: 'vendor.customer_note_deleted',
        entityType: 'vendor_customer_note',
        entityId: noteId.data,
        details: { customerId: customerId.data },
      });
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Customer note not found.' });
    return res.status(204).end();
  });
}

export function createPostgresVendorRouter({ database, storage = null }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  wrapAsyncRoutes(router);

  router.use(requirePlatformUser);
  router.use('/notifications', (req, res, next) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) {
      return res.status(403).json({ error: 'Provider vendor access is required.' });
    }
    return next();
  });
  router.get('/notifications', async (req, res) => {
    const result = await database.query(
      `SELECT id, title, message, notification_type, related_entity_type, related_entity_id, status, created_at
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [req.platformUser.id],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), title: row.title, message: row.message, type: row.notification_type,
      relatedType: row.related_entity_type, relatedId: row.related_entity_id,
      read: row.status === 'read', status: row.status, createdAt: row.created_at,
    })));
  });
  router.post('/notifications/:id/read', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid notification ID is required.' });
    const result = await database.inTransaction(async (tx) => {
      const changed = await tx.query(
        `UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND user_id = $2 AND status <> 'read' RETURNING id`,
        [id.data, req.platformUser.id],
      );
      if (changed.rows.length) {
        await tx.query(
          `INSERT INTO notification_history (notification_id, actor_id, action)
           VALUES ($1, $2, 'read')`,
          [id.data, req.platformUser.id],
        );
        return true;
      }
      const existing = await tx.query(
        'SELECT id FROM notifications WHERE id = $1 AND user_id = $2',
        [id.data, req.platformUser.id],
      );
      return existing.rows.length > 0;
    });
    if (!result) return res.status(404).json({ error: 'Notification not found.' });
    return res.json({ data: { id: id.data, read: true } });
  });
  router.post('/notifications/read-all', async (req, res) => {
    const count = await database.inTransaction(async (tx) => {
      const result = await tx.query(
        `WITH changed AS (
           UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, NOW())
           WHERE user_id = $1 AND status <> 'read' RETURNING id
         ), history AS (
           INSERT INTO notification_history (notification_id, actor_id, action)
           SELECT id, $1, 'read' FROM changed RETURNING notification_id
         )
         SELECT COUNT(*)::integer AS changed FROM changed`,
        [req.platformUser.id],
      );
      return result.rows[0].changed;
    });
    return res.json({ data: { changed: count } });
  });
  router.use(async (req, res, next) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    try {
      const vendor = await loadVendor(database, req.platformUser.id);
      if (!vendor) {
        req.vendor = null;
        const canLoadSetupData = req.method === 'GET'
          && ['/profile', '/categories', '/account'].includes(req.path);
        const canCreateProfile = req.method === 'POST' && req.path === '/profile';
        if (canLoadSetupData || canCreateProfile) return next();
        return res.status(409).json({
          error: 'Complete your business profile before using this provider feature.',
          code: 'VENDOR_PROFILE_REQUIRED',
        });
      }
      req.vendor = vendor;
      if (vendor.verification_status !== 'verified' && req.method !== 'GET') {
        const canUpdateProfile = req.path === '/profile' && req.method === 'PATCH'
          && vendor.verification_status !== 'suspended';
        const canUpdateAccount = req.path === '/account' && req.method === 'PATCH'
          && vendor.verification_status !== 'suspended';
        const canChangePassword = req.path === '/account/password' && req.method === 'POST'
          && vendor.verification_status !== 'suspended';
        const canUploadVerification = req.path === '/verification/documents' && req.method === 'POST'
          && ['pending', 'under_review', 'information_requested'].includes(vendor.verification_status);
        const canUploadBusinessMedia = req.path === '/media' && req.method === 'POST'
          && ((!req.query.serviceId && !req.query.productId && ['logo', 'cover', 'portfolio'].includes(req.query.type))
            || (req.query.type === 'product' && Boolean(req.query.productId)))
          && vendor.verification_status !== 'suspended';
        if (!canUpdateProfile && !canUpdateAccount && !canChangePassword
          && !canUploadVerification && !canUploadBusinessMedia) {
          return res.status(403).json({
            error: `Vendor access is unavailable while the account is ${vendor.verification_status.replaceAll('_', ' ')}.`,
          });
        }
      }
      return next();
    } catch (error) {
      return next(error);
    }
  });

  registerProviderCustomerRoutes(router, database);

  router.get('/overview', async (req, res) => {
    const vendorId = req.vendor.id;
    const userId = req.platformUser.id;
    const result = await database.query(
      `WITH service_summary AS (
         SELECT COUNT(*)::int AS total_services,
                COUNT(*) FILTER (WHERE status = 'active')::int AS active_services,
                COUNT(*) FILTER (WHERE status <> 'active')::int AS inactive_services
         FROM services WHERE vendor_id = $1
       ),
       booking_summary AS (
         SELECT COUNT(*)::int AS total_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('requested', 'under_review', 'quoted'))::int AS pending_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress'))::int AS confirmed_bookings,
                COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed_bookings,
                COUNT(DISTINCT e.organizer_id)::int AS total_customers,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress')
                  AND e.start_date >= NOW())::int AS upcoming_bookings
         FROM bookings b
         LEFT JOIN events e ON e.id = b.event_id
         WHERE b.vendor_id = $1
       ),
       availability_summary AS (
         SELECT COUNT(*)::int AS upcoming_dates
         FROM vendor_availability
         WHERE vendor_id = $1 AND status = 'available' AND available_date >= CURRENT_DATE
       ),
       quotation_summary AS (
         SELECT COUNT(*)::int AS pending_quotations
         FROM quotations
         WHERE vendor_id = $1 AND status IN ('draft', 'sent', 'revision_requested')
       ),
       payment_summary AS (
         SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0) AS total_earnings,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('pending', 'authorized')), 0) AS pending_payouts
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         WHERE b.vendor_id = $1
       ),
       rating_summary AS (
         SELECT COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating
         FROM reviews r
         JOIN bookings b ON b.id = r.booking_id
         WHERE b.vendor_id = $1 AND r.status = 'published'
       ),
       message_summary AS (
         SELECT COUNT(*)::int AS unread_messages
         FROM messages WHERE recipient_id = $2 AND read_at IS NULL
       ),
       notification_summary AS (
         SELECT COUNT(*)::int AS unread_notifications
         FROM notifications WHERE user_id = $2 AND status <> 'read'
       )
       SELECT service_summary.*, booking_summary.*, availability_summary.*,
              quotation_summary.*, payment_summary.*, rating_summary.*,
              message_summary.*, notification_summary.*
       FROM service_summary
       CROSS JOIN booking_summary
       CROSS JOIN availability_summary
       CROSS JOIN quotation_summary
       CROSS JOIN payment_summary
       CROSS JOIN rating_summary
       CROSS JOIN message_summary
       CROSS JOIN notification_summary`,
      [vendorId, userId],
    );
    const summary = result.rows[0];
    if (!summary) throw new Error('PostgreSQL vendor overview query returned no result.');
    return respond(res, {
      totalServices: Number(summary.total_services),
      activeServices: Number(summary.active_services),
      inactiveServices: Number(summary.inactive_services),
      pendingBookings: Number(summary.pending_bookings),
      confirmedBookings: Number(summary.confirmed_bookings),
      completedBookings: Number(summary.completed_bookings),
      totalBookings: Number(summary.total_bookings),
      totalCustomers: Number(summary.total_customers),
      upcomingBookings: Number(summary.upcoming_bookings),
      upcomingDates: Number(summary.upcoming_dates),
      pendingQuotations: Number(summary.pending_quotations),
      totalEarnings: Number(summary.total_earnings),
      pendingPayouts: Number(summary.pending_payouts),
      averageRating: Number(summary.average_rating),
      unreadMessages: Number(summary.unread_messages),
      notifications: Number(summary.unread_notifications),
      unreadNotifications: Number(summary.unread_notifications),
    });
  });

  router.get('/profile', (req, res) => req.vendor
    ? respond(res, profileResponse(req.vendor))
    : res.json({ data: null, profileRequired: true }));
  router.post('/profile', async (req, res) => {
    const parsed = profileCreateSchema.safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    const category = await database.query(
      'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
      [parsed.data.categoryId],
    );
    if (!category.rows.length) return res.status(400).json({ error: 'Select an active service category.' });

    const city = parsed.data.city || null;
    const serviceAreas = parsed.data.serviceAreas || (city ? [city] : []);
    let created;
    try {
      created = await database.inTransaction(async (tx) => {
        const phone = parsed.data.phone || null;
        if (phone) {
          const duplicate = await tx.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [phone, req.platformUser.id],
          );
          if (duplicate.rows.length) throw httpError('That phone number is already in use.', 409);
        }
        const result = await tx.query(
          `INSERT INTO vendor_profiles
             (user_id, business_name, category_id, city, address, description, service_areas,
              operating_hours, website, notification_preferences, booking_preferences, verification_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10::jsonb, $11::jsonb, 'pending')
           ON CONFLICT (user_id) DO NOTHING
           RETURNING id`,
          [
            req.platformUser.id,
            parsed.data.businessName,
            parsed.data.categoryId,
            city,
            parsed.data.address || null,
            parsed.data.description,
            JSON.stringify(serviceAreas),
            JSON.stringify(parsed.data.operatingHours || {}),
            parsed.data.website || null,
            JSON.stringify(parsed.data.notificationPreferences || {}),
            JSON.stringify(parsed.data.bookingPreferences || {}),
          ],
        );
        if (!result.rows[0]) return null;
        if (parsed.data.phone !== undefined) {
          await tx.query('UPDATE users SET phone = $1 WHERE id = $2', [phone, req.platformUser.id]);
        }
        return result.rows[0];
      });
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'uq_users_phone') {
        throw httpError('That phone number is already in use.', 409);
      }
      throw error;
    }
    if (!created) {
      return res.status(409).json({ error: 'A business profile already exists. Refresh and try again.' });
    }
    const vendor = await loadVendor(database, req.platformUser.id);
    if (!vendor) throw new Error('Created provider business profile could not be loaded.');
    return res.status(201).json({ data: profileResponse(vendor) });
  });
  router.patch('/profile', async (req, res) => {
    const parsed = profilePatchSchema.safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    const fields = {
      businessName: ['business_name', false],
      categoryId: ['category_id', false],
      city: ['city', false],
      address: ['address', false],
      description: ['description', false],
      serviceAreas: ['service_areas', true],
      operatingHours: ['operating_hours', true],
      website: ['website', false],
      notificationPreferences: ['notification_preferences', true],
      bookingPreferences: ['booking_preferences', true],
    };
    const selected = Object.keys(fields).filter((key) => parsed.data[key] !== undefined);
    if (!selected.length && parsed.data.phone === undefined) {
      return res.status(400).json({ error: 'Provide at least one profile field to update.' });
    }
    if (parsed.data.categoryId !== undefined && parsed.data.categoryId !== null) {
      const category = await database.query(
        'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
        [parsed.data.categoryId],
      );
      if (!category.rows.length) return res.status(400).json({ error: 'Select an active service category.' });
    }
    const phone = parsed.data.phone || null;
    try {
      await database.inTransaction(async (tx) => {
        if (phone) {
          const duplicate = await tx.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [phone, req.platformUser.id],
          );
          if (duplicate.rows.length) throw httpError('That phone number is already in use.', 409);
        }
        if (selected.length) {
          const values = selected.map((key) => fields[key][1] ? JSON.stringify(parsed.data[key]) : parsed.data[key]);
          const assignments = selected.map((key, index) => `${fields[key][0]} = $${index + 1}${fields[key][1] ? '::jsonb' : ''}`);
          values.push(req.platformUser.id);
          await tx.query(
            `UPDATE vendor_profiles SET ${assignments.join(', ')} WHERE user_id = $${values.length}`,
            values,
          );
        }
        if (parsed.data.phone !== undefined) {
          await tx.query('UPDATE users SET phone = $1 WHERE id = $2', [phone, req.platformUser.id]);
        }
      });
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'uq_users_phone') {
        throw httpError('That phone number is already in use.', 409);
      }
      throw error;
    }
    const vendor = await loadVendor(database, req.platformUser.id);
    return respond(res, profileResponse(vendor));
  });

  router.get('/verification', async (req, res) => {
    const [documents, history] = await Promise.all([
      database.query(
        `SELECT id, original_name, content_type, file_size, created_at
         FROM vendor_verification_documents WHERE vendor_id = $1 ORDER BY created_at DESC`,
        [req.vendor.id],
      ),
      database.query(
        `SELECT from_status, to_status, reason, created_at
         FROM vendor_verification_history WHERE vendor_id = $1 ORDER BY created_at DESC`,
        [req.vendor.id],
      ),
    ]);
    return respond(res, {
      status: req.vendor.verification_status,
      submittedAt: req.vendor.created_at,
      reviewProgress: req.vendor.verification_status.replaceAll('_', ' '),
      reasons: req.vendor.verification_reason ? [req.vendor.verification_reason] : [],
      documents: documents.rows.map((document) => ({
        ...document,
        downloadUrl: `/api/vendor/verification/documents/${Number(document.id)}`,
      })),
      history: history.rows,
    });
  });

  router.post('/verification/documents', verificationUpload, async (req, res) => {
    const contentType = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const invalid = validateVendorVerificationDocument(req.body, contentType);
    if (invalid) return res.status(400).json({ error: invalid });
    if (!['pending', 'under_review', 'information_requested'].includes(req.vendor.verification_status)) {
      return res.status(409).json({ error: 'Documents cannot be added for this vendor status.' });
    }
    const name = sanitizeVendorDocumentName(req.query.filename);
    const documentType = typeof req.query.documentType === 'string'
      ? req.query.documentType.trim().slice(0, 80)
      : null;
    const documentNumber = typeof req.query.documentNumber === 'string'
      ? req.query.documentNumber.trim().slice(0, 120)
      : null;
    const expirationDate = typeof req.query.expirationDate === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(req.query.expirationDate)
      ? req.query.expirationDate
      : null;
    const objectKey = storage
      ? createR2ObjectKey('vendor-documents', req.vendor.id, contentType)
      : null;
    if (storage) await storage.putObject({ key: objectKey, body: req.body, contentType });
    let documentId;
    try {
      documentId = await database.inTransaction(async (tx) => {
        await tx.query('SELECT id FROM vendor_profiles WHERE id = $1 FOR UPDATE', [req.vendor.id]);
        const count = await tx.query(
          'SELECT COUNT(*)::integer AS total FROM vendor_verification_documents WHERE vendor_id = $1',
          [req.vendor.id],
        );
        if (count.rows[0].total >= 10) {
          throw httpError('A vendor application may contain at most 10 documents.', 400);
        }
        const saved = await tx.query(
          `INSERT INTO vendor_verification_documents
             (vendor_id, uploaded_by, original_name, content_type, file_size, content, object_key, sha256,
              document_type, document_number, expiration_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date) RETURNING id`,
          [
            req.vendor.id,
            req.platformUser.id,
            name,
            contentType,
            req.body.length,
            storage ? null : req.body,
            objectKey,
            sha256Hex(req.body),
            documentType,
            documentNumber,
            expirationDate,
          ],
        );
        const id = saved.rows[0].id;
        await writeAudit(tx, req, {
          actorId: req.platformUser.id,
          action: 'vendor.document_submitted',
          entityType: 'vendor',
          entityId: req.vendor.id,
          details: { documentId: id, name, contentType, fileSize: req.body.length, storage: storage ? 'r2' : 'postgres' },
        });
        return id;
      });
    } catch (error) {
      if (objectKey) {
        try {
          await storage.deleteObject({ key: objectKey });
        } catch {
          console.error('Failed to remove an R2 verification document after its database transaction failed.');
        }
      }
      throw error;
    }
    return res.status(201).json({
      data: { id: Number(documentId), original_name: name, content_type: contentType, file_size: req.body.length },
    });
  });

  router.get('/verification/documents/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Document ID is invalid.' });
    const result = await database.query(
      `SELECT content, content_type, file_size, object_key
       FROM vendor_verification_documents WHERE id = $1 AND vendor_id = $2`,
      [id.data, req.vendor.id],
    );
    const document = result.rows[0];
    if (!document) return res.status(404).json({ error: 'Verification document not found.' });
    if (document.object_key) {
      if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
      const object = await storage.getObject({ key: document.object_key });
      res.set({
        'Content-Type': document.content_type || object.contentType || 'application/octet-stream',
        'Content-Length': document.file_size,
        'Content-Disposition': 'attachment; filename="verification-document"',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.send(object.body);
    }
    res.set({
      'Content-Type': document.content_type,
      'Content-Length': document.file_size,
      'Content-Disposition': 'attachment',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(document.content);
  });

  router.get('/services', requirePermission('services.manage_own'), async (req, res) => {
    const result = await database.query(
      `SELECT s.id, s.title, s.description, s.price, s.currency, s.status,
              s.approval_status, s.category_id, s.created_at,
              COALESCE(sc.name, 'General') AS category,
              (SELECT COUNT(*)::integer FROM bookings b WHERE b.service_id = s.id) AS booking_count,
              (SELECT COUNT(*)::integer FROM quotations q WHERE q.service_id = s.id) AS request_count,
              COALESCE(rating_summary.average_rating, 0) AS average_rating,
              COALESCE(rating_summary.rating_count, 0) AS rating_count
       FROM services s LEFT JOIN service_categories sc ON sc.id = s.category_id
       LEFT JOIN LATERAL (
         SELECT ROUND(AVG(r.rating)::numeric, 1) AS average_rating, COUNT(*)::integer AS rating_count
         FROM reviews r JOIN bookings b ON b.id = r.booking_id
         WHERE b.service_id = s.id AND r.status = 'published'
       ) rating_summary ON TRUE
       WHERE s.vendor_id = $1 ORDER BY s.created_at DESC`,
      [req.vendor.id],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), name: row.title, title: row.title, description: row.description || '',
      category: row.category, status: labelStatus(row.status), price: Number(row.price || 0),
      categoryId: row.category_id === null ? null : Number(row.category_id),
      currency: row.currency, bookings: Number(row.booking_count || 0),
      requestCount: Number(row.request_count || 0), createdAt: row.created_at,
      averageRating: Number(row.average_rating || 0), ratingCount: Number(row.rating_count || 0),
      approvalStatus: row.approval_status || 'pending',
    })));
  });

  router.get('/services/:id', requirePermission('services.manage_own'), async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const result = await database.query(
      `SELECT s.id, s.title, s.description, s.price, s.currency, s.status,
              s.approval_status, s.category_id, s.created_at,
              COALESCE(sc.name, 'General') AS category,
              (SELECT COUNT(*)::integer FROM bookings b WHERE b.service_id = s.id) AS booking_count,
              (SELECT COUNT(*)::integer FROM quotations q WHERE q.service_id = s.id) AS request_count,
              COALESCE(rating_summary.average_rating, 0) AS average_rating,
              COALESCE(rating_summary.rating_count, 0) AS rating_count
       FROM services s LEFT JOIN service_categories sc ON sc.id = s.category_id
       LEFT JOIN LATERAL (
         SELECT ROUND(AVG(r.rating)::numeric, 1) AS average_rating, COUNT(*)::integer AS rating_count
         FROM reviews r JOIN bookings b ON b.id = r.booking_id
         WHERE b.service_id = s.id AND r.status = 'published'
       ) rating_summary ON TRUE
       WHERE s.id = $1 AND s.vendor_id = $2`,
      [id.data, req.vendor.id],
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Service not found.' });
    return respond(res, {
      id: Number(row.id), name: row.title, title: row.title, description: row.description || '',
      category: row.category, categoryId: row.category_id === null ? null : Number(row.category_id),
      status: labelStatus(row.status), approvalStatus: row.approval_status,
      price: Number(row.price || 0), currency: row.currency,
      bookings: Number(row.booking_count || 0), requestCount: Number(row.request_count || 0),
      createdAt: row.created_at, averageRating: Number(row.average_rating || 0),
      ratingCount: Number(row.rating_count || 0),
    });
  });

  router.get('/services/:id/history', requirePermission('services.manage_own'), async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const service = await database.query(
      'SELECT id FROM services WHERE id = $1 AND vendor_id = $2 LIMIT 1',
      [id.data, req.vendor.id],
    );
    if (!service.rows.length) return res.status(404).json({ error: 'Service not found.' });
    const result = await database.query(
      `SELECT id, action, details, created_at
       FROM audit_logs
       WHERE entity_type = 'service' AND entity_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 50`,
      [String(id.data)],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id),
      action: row.action,
      details: typeof row.details === 'string' ? JSON.parse(row.details) : row.details || {},
      createdAt: row.created_at,
    })));
  });

  router.post('/services', requirePermission('services.manage_own'), async (req, res) => {
    const parsed = serviceSchema.safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    if (parsed.data.categoryId != null) {
      const category = await database.query('SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE', [parsed.data.categoryId]);
      if (!category.rows.length) return res.status(400).json({ error: 'Select an active service category.' });
    }
    if (parsed.data.status === 'active' && req.vendor.verification_status !== 'verified') {
      return res.status(409).json({ error: 'Vendor verification is required before publishing a service.' });
    }
    const setting = await database.query(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'",
    );
    const currency = parsed.data.currency || setting.rows[0]?.setting_value || 'ETB';
    const id = await database.inTransaction(async (tx) => {
      const created = await tx.query(
        `INSERT INTO services (vendor_id, category_id, title, description, price, currency, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [req.vendor.id, parsed.data.categoryId ?? null, parsed.data.title, parsed.data.description,
          parsed.data.price ?? null, currency, parsed.data.status],
      );
      const serviceId = Number(created.rows[0].id);
      await writeAudit(tx, req, {
        actorId: req.platformUser.id,
        action: 'service.created',
        entityType: 'service',
        entityId: serviceId,
        details: { title: parsed.data.title, status: parsed.data.status },
      });
      return serviceId;
    });
    return res.status(201).json({ success: true, data: {
      id, vendorId: Number(req.vendor.id), title: parsed.data.title, description: parsed.data.description,
      categoryId: parsed.data.categoryId ?? null, price: parsed.data.price ?? null,
      currency, status: labelStatus(parsed.data.status),
    } });
  });

  const updateService = async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = serviceSchema.partial().safeParse(req.body || {});
    if (!id.success || !parsed.success) return id.success ? validationError(res, parsed.error) : res.status(400).json({ error: 'Service ID is invalid.' });
    const keys = Object.keys(parsed.data);
    if (!keys.length) return res.status(400).json({ error: 'Provide at least one service field to update.' });
    const service = await database.query('SELECT id, status FROM services WHERE id = $1 AND vendor_id = $2', [id.data, req.vendor.id]);
    if (!service.rows[0]) return res.status(404).json({ error: 'Service not found.' });
    if (parsed.data.categoryId != null) {
      const category = await database.query('SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE', [parsed.data.categoryId]);
      if (!category.rows.length) return res.status(400).json({ error: 'Select an active service category.' });
    }
    if (parsed.data.status === 'active' && req.vendor.verification_status !== 'verified') {
      return res.status(409).json({ error: 'Vendor verification is required before publishing a service.' });
    }
    const columns = { title: 'title', description: 'description', categoryId: 'category_id', price: 'price', currency: 'currency', status: 'status' };
    const values = keys.map((key) => parsed.data[key]);
    const assignments = keys.map((key, index) => `${columns[key]} = $${index + 1}`);
    values.push(id.data, req.vendor.id);
    await database.inTransaction(async (tx) => {
      await tx.query(`UPDATE services SET ${assignments.join(', ')} WHERE id = $${values.length - 1} AND vendor_id = $${values.length}`, values);
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'service.updated', entityType: 'service', entityId: id.data,
        details: { fields: keys, status: parsed.data.status || service.rows[0].status },
      });
    });
    return respond(res, { id: id.data, status: labelStatus(parsed.data.status || service.rows[0].status) });
  };
  router.patch('/services/:id', requirePermission('services.manage_own'), updateService);
  router.put('/services/:id', requirePermission('services.manage_own'), updateService);

  router.patch('/services/:id/status', requirePermission('services.manage_own'), async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = z.object({ status: z.enum(['draft', 'active']) }).strict().safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    if (!parsed.success) return validationError(res, parsed.error);
    const service = await database.query(
      'SELECT id FROM services WHERE id = $1 AND vendor_id = $2',
      [id.data, req.vendor.id],
    );
    if (!service.rows.length) return res.status(404).json({ error: 'Service not found.' });
    if (parsed.data.status === 'active' && req.vendor.verification_status !== 'verified') {
      return res.status(409).json({ error: 'Vendor verification is required before activating a service.' });
    }
    await database.inTransaction(async (tx) => {
      await tx.query(
        'UPDATE services SET status = $1 WHERE id = $2 AND vendor_id = $3',
        [parsed.data.status, id.data, req.vendor.id],
      );
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'service.status_updated', entityType: 'service',
        entityId: id.data, details: { status: parsed.data.status },
      });
    });
    return respond(res, { id: id.data, status: labelStatus(parsed.data.status) });
  });

  router.delete('/services/:id', requirePermission('services.manage_own'), async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const result = await database.inTransaction(async (tx) => {
      const owned = await tx.query(
        'SELECT id FROM services WHERE id = $1 AND vendor_id = $2 FOR UPDATE',
        [id.data, req.vendor.id],
      );
      if (!owned.rows.length) return 'missing';
      const upcoming = await tx.query(
        `SELECT b.id FROM bookings b
         LEFT JOIN events e ON e.id = b.event_id
         WHERE b.service_id = $1 AND b.vendor_id = $2
           AND b.status IN ('accepted', 'confirmed', 'in_progress')
           AND COALESCE(b.scheduled_date::timestamptz, e.start_date) > CURRENT_TIMESTAMP
         LIMIT 1`,
        [id.data, req.vendor.id],
      );
      if (upcoming.rows.length) return 'upcoming';
      const changed = await tx.query(
        `UPDATE services SET status = 'archived'
         WHERE id = $1 AND vendor_id = $2 AND status <> 'archived' RETURNING id`,
        [id.data, req.vendor.id],
      );
      if (changed.rows.length) {
        await writeAudit(tx, req, {
          actorId: req.platformUser.id, action: 'service.archived', entityType: 'service', entityId: id.data, details: {},
        });
        return 'archived';
      }
      return 'archived';
    });
    if (result === 'missing') return res.status(404).json({ error: 'Service not found.' });
    if (result === 'upcoming') {
      return res.status(409).json({
        error: 'This service has upcoming bookings and cannot be deleted. Deactivate it instead.',
        code: 'SERVICE_HAS_UPCOMING_BOOKINGS',
      });
    }
    return res.status(204).end();
  });

  router.get('/services/:serviceId/packages', async (req, res) => {
    const serviceId = parseId(req.params.serviceId);
    if (!serviceId.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const result = await database.query(
      `SELECT p.id, p.service_id, p.name, p.description, p.price, p.currency,
              p.included_features, p.extras, p.minimum_booking, p.is_active
       FROM service_packages p JOIN services s ON s.id = p.service_id
       WHERE p.service_id = $1 AND s.vendor_id = $2 ORDER BY p.price, p.id`,
      [serviceId.data, req.vendor.id],
    );
    return respond(res, result.rows.map(mapPackage));
  });

  router.get('/packages', async (req, res) => {
    const result = await database.query(
      `SELECT p.id, p.service_id, p.name, p.description, p.price, p.currency,
              p.included_features, p.extras, p.minimum_booking, p.is_active
       FROM service_packages p JOIN services s ON s.id = p.service_id
       WHERE s.vendor_id = $1 ORDER BY p.price, p.id`,
      [req.vendor.id],
    );
    return respond(res, result.rows.map(mapPackage));
  });

  router.post('/services/:serviceId/packages', requirePermission('services.manage_own'), async (req, res) => {
    const serviceId = parseId(req.params.serviceId);
    const parsed = packageSchema.safeParse(req.body || {});
    if (!serviceId.success || !parsed.success) return serviceId.success ? validationError(res, parsed.error) : res.status(400).json({ error: 'Service ID is invalid.' });
    const owned = await database.query('SELECT id FROM services WHERE id = $1 AND vendor_id = $2', [serviceId.data, req.vendor.id]);
    if (!owned.rows.length) return res.status(404).json({ error: 'Service not found.' });
    const setting = await database.query("SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'");
    const currency = parsed.data.currency || setting.rows[0]?.setting_value || 'ETB';
    const created = await database.query(
      `INSERT INTO service_packages
         (service_id, name, description, price, currency, included_features, extras, minimum_booking, is_active)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9) RETURNING id`,
      [serviceId.data, parsed.data.name, parsed.data.description, parsed.data.price, currency,
        JSON.stringify(parsed.data.includedFeatures), JSON.stringify(parsed.data.extras),
        parsed.data.minimumBooking, parsed.data.isActive],
    );
    return res.status(201).json({ data: { id: Number(created.rows[0].id), serviceId: serviceId.data, ...parsed.data, currency } });
  });

  router.patch('/services/:serviceId/packages/:packageId', requirePermission('services.manage_own'), async (req, res) => {
    const serviceId = parseId(req.params.serviceId);
    const packageId = parseId(req.params.packageId);
    const parsed = packageSchema.partial().safeParse(req.body || {});
    if (!serviceId.success || !packageId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.success ? 'Package ID is invalid.' : parsed.error.issues[0]?.message });
    }
    if (!Object.keys(parsed.data).length) return res.status(400).json({ error: 'Provide at least one package change.' });
    const columns = {
      name: 'name', description: 'description', price: 'price', currency: 'currency',
      includedFeatures: 'included_features', extras: 'extras', minimumBooking: 'minimum_booking', isActive: 'is_active',
    };
    const keys = Object.keys(parsed.data);
    const values = keys.map((key) => ['includedFeatures', 'extras'].includes(key) ? JSON.stringify(parsed.data[key]) : parsed.data[key]);
    const assignments = keys.map((key, index) => `${columns[key]} = $${index + 1}${['includedFeatures', 'extras'].includes(key) ? '::jsonb' : ''}`);
    values.push(packageId.data, serviceId.data, req.vendor.id);
    const result = await database.query(
      `UPDATE service_packages p SET ${assignments.join(', ')}
       FROM services s
       WHERE p.id = $${values.length - 2} AND p.service_id = $${values.length - 1}
         AND s.id = p.service_id AND s.vendor_id = $${values.length} RETURNING p.id`,
      values,
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Service package not found.' });
    return respond(res, { id: packageId.data, serviceId: serviceId.data, ...parsed.data });
  });

  router.delete('/services/:serviceId/packages/:packageId', requirePermission('services.manage_own'), async (req, res) => {
    const serviceId = parseId(req.params.serviceId);
    const packageId = parseId(req.params.packageId);
    if (!serviceId.success || !packageId.success) return res.status(400).json({ error: 'Package ID is invalid.' });
    const result = await database.query(
      `DELETE FROM service_packages p USING services s
       WHERE p.id = $1 AND p.service_id = $2 AND s.id = p.service_id AND s.vendor_id = $3
       RETURNING p.id`,
      [packageId.data, serviceId.data, req.vendor.id],
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Service package not found.' });
    return res.status(204).end();
  });

  router.get('/media', async (req, res) => {
    const serviceId = req.query.serviceId ? parseId(req.query.serviceId) : null;
    const productId = req.query.productId ? parseId(req.query.productId) : null;
    if ((serviceId && !serviceId.success) || (productId && !productId.success)
      || (serviceId && productId)) return res.status(400).json({ error: 'Media listing filter is invalid.' });
    const values = [req.vendor.id];
    const filter = serviceId ? ' AND service_id = $2'
      : productId ? ' AND product_id = $2' : '';
    if (serviceId) values.push(serviceId.data);
    if (productId) values.push(productId.data);
    const result = await database.query(
      `SELECT id, service_id, product_id, media_type, original_name, content_type, file_size, created_at
       FROM vendor_media WHERE vendor_id = $1${filter} ORDER BY created_at DESC, id DESC`,
      values,
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), serviceId: row.service_id === null ? null : Number(row.service_id),
      productId: row.product_id === null ? null : Number(row.product_id),
      type: row.media_type, name: row.original_name, contentType: row.content_type,
      fileSize: Number(row.file_size), createdAt: row.created_at,
    })));
  });

  router.post('/media', mediaUpload, async (req, res) => {
    const parsed = z.object({
      type: z.enum(['logo', 'cover', 'portfolio', 'service', 'product']),
      serviceId: z.coerce.number().int().positive().optional(),
      productId: z.coerce.number().int().positive().optional(),
      filename: z.string().trim().min(1).max(180).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Image upload details are invalid.' });
    const isServiceImage = parsed.data.type === 'service';
    const isProductImage = parsed.data.type === 'product';
    if ((isServiceImage !== Boolean(parsed.data.serviceId))
      || (isProductImage !== Boolean(parsed.data.productId))
      || (parsed.data.serviceId && parsed.data.productId)) {
      return res.status(400).json({ error: 'Select exactly one service or product for listing images.' });
    }
    const mimeType = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const validation = validateProfilePhoto(mimeType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    if (parsed.data.serviceId) {
      const service = await database.query('SELECT id FROM services WHERE id = $1 AND vendor_id = $2', [parsed.data.serviceId, req.vendor.id]);
      if (!service.rows.length) return res.status(404).json({ error: 'Service not found.' });
    }
    if (parsed.data.productId) {
      const product = await database.query(
        'SELECT id FROM products WHERE id = $1 AND vendor_id = $2 AND status <> $3',
        [parsed.data.productId, req.vendor.id, 'archived'],
      );
      if (!product.rows.length) return res.status(404).json({ error: 'Product not found.' });
    }
    const name = (parsed.data.filename || `${parsed.data.type}-image`).replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180);
    const objectKey = storage ? createR2ObjectKey('vendor-media', req.vendor.id, mimeType) : null;
    if (storage) await storage.putObject({ key: objectKey, body: req.body, contentType: mimeType });
    let mediaId;
    try {
      mediaId = await database.inTransaction(async (tx) => {
        const result = await tx.query(
          `INSERT INTO vendor_media
             (vendor_id, service_id, product_id, media_type, original_name, content_type,
              file_size, content, object_key, sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [
            req.vendor.id,
            parsed.data.serviceId || null,
            parsed.data.productId || null,
            parsed.data.type,
            name,
            mimeType,
            req.body.length,
            storage ? null : req.body,
            objectKey,
            sha256Hex(req.body),
          ],
        );
        const id = result.rows[0].id;
        await writeAudit(tx, req, {
          actorId: req.platformUser.id,
          action: 'vendor.media_uploaded',
          entityType: parsed.data.serviceId ? 'service' : parsed.data.productId ? 'product' : 'vendor',
          entityId: parsed.data.serviceId || parsed.data.productId || req.vendor.id,
          details: {
            mediaId: id,
            type: parsed.data.type,
            fileSize: req.body.length,
            storage: storage ? 'r2' : 'postgres',
          },
        });
        return Number(id);
      });
    } catch (error) {
      if (objectKey) {
        try {
          await storage.deleteObject({ key: objectKey });
        } catch {
          console.error('Failed to remove an R2 vendor image after its database transaction failed.');
        }
      }
      throw error;
    }
    return res.status(201).json({ data: {
      id: mediaId, serviceId: parsed.data.serviceId || null, productId: parsed.data.productId || null,
      type: parsed.data.type, name, contentType: mimeType, fileSize: req.body.length,
    } });
  });

  router.get('/media/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Media ID is invalid.' });
    const result = await database.query(
      'SELECT content, content_type, file_size, object_key FROM vendor_media WHERE id = $1 AND vendor_id = $2',
      [id.data, req.vendor.id],
    );
    const media = result.rows[0];
    if (!media) return res.status(404).json({ error: 'Image not found.' });
    if (req.query.format === 'url') {
      if (media.object_key) {
        if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
        const url = await storage.getReadUrl({
          key: media.object_key,
          expiresIn: 300,
          contentDisposition: 'inline',
        });
        return res.json({ url });
      }
      return res.json({ url: `/api/vendor/media/${id.data}` });
    }
    if (media.object_key) {
      if (!storage) return res.status(503).json({ error: 'Private file storage is unavailable.' });
      const url = await storage.getReadUrl({
        key: media.object_key,
        expiresIn: 300,
        contentDisposition: 'inline',
      });
      res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.redirect(302, url);
    }
    res.set({
      'Content-Type': media.content_type, 'Content-Length': media.file_size,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    });
    return res.send(media.content);
  });

  router.delete('/media/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Media ID is invalid.' });
    const deleted = await database.inTransaction(async (tx) => {
      const current = await tx.query(
        'SELECT id, object_key FROM vendor_media WHERE id = $1 AND vendor_id = $2 FOR UPDATE',
        [id.data, req.vendor.id],
      );
      const media = current.rows[0];
      if (!media) return null;
      if (media.object_key && !storage) {
        throw httpError('Private file storage is unavailable.', 503);
      }
      await tx.query('DELETE FROM vendor_media WHERE id = $1 AND vendor_id = $2', [id.data, req.vendor.id]);
      await writeAudit(tx, req, {
        actorId: req.platformUser.id,
        action: 'vendor.media_deleted',
        entityType: 'vendor',
        entityId: req.vendor.id,
        details: { mediaId: id.data },
      });
      return media;
    });
    if (!deleted) return res.status(404).json({ error: 'Image not found.' });
    if (deleted.object_key && storage) {
      try {
        await storage.deleteObject({ key: deleted.object_key });
      } catch {
        console.error('Failed to delete a removed vendor image from Cloudflare R2.');
        return res.status(503).json({ error: 'The image record was removed, but storage cleanup failed.' });
      }
    }
    return res.status(204).end();
  });

  router.get('/categories', async (_req, res) => {
    const result = await database.query(
      'SELECT id, name, description, is_active FROM service_categories WHERE is_active = TRUE ORDER BY display_order, name',
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), name: row.name, description: row.description || '', active: Boolean(row.is_active),
    })));
  });

  router.get('/pricing', async (req, res) => {
    const result = await database.query(
      `SELECT p.id, p.service_id, p.name, p.description, p.price, p.currency,
              p.included_features, p.extras, p.minimum_booking, p.is_active, s.title AS service_title
       FROM service_packages p JOIN services s ON s.id = p.service_id
       WHERE s.vendor_id = $1 ORDER BY p.price, p.id`,
      [req.vendor.id],
    );
    const setting = await database.query("SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'");
    const prices = result.rows.map((row) => Number(row.price)).filter((price) => price > 0);
    return respond(res, {
      currency: result.rows[0]?.currency || setting.rows[0]?.setting_value || 'ETB',
      basePrice: prices.length ? Math.min(...prices) : 0,
      packages: result.rows.map(mapPackage),
    });
  });

  router.get('/history', async (req, res) => {
    const result = await database.query(
      `SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.status, b.created_at,
              e.title AS event_title, TO_CHAR(e.start_date, 'YYYY-MM-DD') AS event_start_date,
              u.full_name AS customer_name,
              (SELECT p.status FROM payments p WHERE p.booking_id = b.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status
       FROM bookings b JOIN events e ON e.id = b.event_id JOIN users u ON u.id = e.organizer_id
       WHERE b.vendor_id = $1 AND b.status IN ('completed', 'rejected', 'cancelled')
       ORDER BY b.created_at DESC`,
      [req.vendor.id],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), customer: row.customer_name, event: row.event_title,
      service: row.service_description, status: labelStatus(row.status),
      amount: Number(row.quoted_amount || 0), currency: row.currency,
      date: row.event_start_date, paymentStatus: row.payment_status || 'unpaid',
    })));
  });

  router.get('/tasks', async (req, res) => {
    const result = await database.query(
      `SELECT t.id, t.event_id, t.booking_id, t.title, t.details, t.due_at, t.status,
              t.created_at, t.updated_at, e.title AS event_title, b.service_description,
              organizer.full_name AS organizer_name
       FROM event_vendor_tasks t JOIN bookings b ON b.id = t.booking_id
       JOIN events e ON e.id = t.event_id JOIN users organizer ON organizer.id = e.organizer_id
       WHERE b.vendor_id = $1 ORDER BY t.due_at NULLS LAST, t.id DESC`,
      [req.vendor.id],
    );
    return respond(res, result.rows.map((row) => ({
      ...row, id: Number(row.id), eventId: Number(row.event_id), bookingId: Number(row.booking_id),
    })));
  });

  router.patch('/tasks/:id/status', async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = z.object({ status: z.enum(['in_progress', 'completed', 'blocked']) }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Task status is invalid.' });
    const task = await database.query(
      `SELECT t.id, t.title, t.status, e.id AS event_id, e.title AS event_title, e.organizer_id
       FROM event_vendor_tasks t JOIN bookings b ON b.id = t.booking_id
       JOIN events e ON e.id = t.event_id
       WHERE t.id = $1 AND b.vendor_id = $2`,
      [id.data, req.vendor.id],
    );
    if (!task.rows[0]) return res.status(404).json({ error: 'Vendor task not found.' });
    const row = task.rows[0];
    if (row.status === parsed.data.status) return res.json({ data: { id: id.data, status: row.status } });
    await database.inTransaction(async (tx) => {
      await tx.query('UPDATE event_vendor_tasks SET status = $1 WHERE id = $2', [parsed.data.status, id.data]);
      await notify(tx, {
        userId: row.organizer_id, title: 'Vendor task updated',
        message: `${row.event_title}: ${row.title} is ${parsed.data.status.replaceAll('_', ' ')}.`,
        type: 'event', relatedType: 'event', relatedId: row.event_id, actorId: req.platformUser.id,
      });
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'vendor.task_status_updated',
        entityType: 'event', entityId: row.event_id,
        details: { taskId: id.data, previousStatus: row.status, status: parsed.data.status },
      });
    });
    return res.json({ data: { id: id.data, status: parsed.data.status } });
  });

  router.get('/payments', async (req, res) => {
    const [payments, refunds] = await Promise.all([
      database.query(
        `SELECT p.id, p.booking_id, p.amount, p.currency, p.provider, p.provider_reference, p.status, p.created_at
         FROM payments p JOIN bookings b ON b.id = p.booking_id
         WHERE b.vendor_id = $1 ORDER BY p.created_at DESC`,
        [req.vendor.id],
      ),
      database.query(
        `SELECT rr.id, rr.payment_id, rr.amount, rr.currency, rr.reason, rr.status,
                rr.decision_reason, rr.created_at, rr.decided_at
         FROM refund_requests rr JOIN payments p ON p.id = rr.payment_id
         JOIN bookings b ON b.id = p.booking_id WHERE b.vendor_id = $1 ORDER BY rr.created_at DESC`,
        [req.vendor.id],
      ),
    ]);
    const rows = payments.rows;
    const earnings = rows.filter((row) => row.status === 'paid').reduce((total, row) => total + Number(row.amount || 0), 0);
    const pending = rows.filter((row) => ['pending', 'authorized'].includes(row.status)).reduce((total, row) => total + Number(row.amount || 0), 0);
    return respond(res, {
      earnings, pendingPayouts: pending, fees: 0, net: earnings,
      transactions: rows.map((row) => ({
        id: Number(row.id), bookingId: Number(row.booking_id), date: row.created_at,
        provider: row.provider || null, reference: row.provider_reference || null,
        status: labelStatus(row.status), amount: Number(row.amount || 0), currency: row.currency,
      })),
      refunds: refunds.rows.map((row) => ({
        id: Number(row.id), paymentId: Number(row.payment_id), amount: Number(row.amount),
        currency: row.currency, reason: row.reason, status: row.status,
        decisionReason: row.decision_reason || null, createdAt: row.created_at, decidedAt: row.decided_at,
      })),
    });
  });

  router.get('/messages', async (req, res) => {
    const result = await database.query(
      `SELECT m.id, m.booking_id, m.sender_id, m.recipient_id, m.body, m.read_at, m.created_at,
              u.full_name AS sender, e.id AS event_id, e.title AS event_title
       FROM messages m JOIN users u ON u.id = m.sender_id
       JOIN bookings b ON b.id = m.booking_id JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND (m.recipient_id = $2 OR m.sender_id = $2)
       ORDER BY m.created_at DESC`,
      [req.vendor.id, req.platformUser.id],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), bookingId: Number(row.booking_id), senderId: Number(row.sender_id),
      recipientId: Number(row.recipient_id), sender: row.sender, eventId: Number(row.event_id),
      event: row.event_title, body: row.body, unread: !row.read_at, createdAt: row.created_at,
    })));
  });

  router.post('/messages', async (req, res) => {
    const parsed = z.object({
      bookingId: z.coerce.number().int().positive(),
      body: z.string().trim().min(1).max(4000),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    const booking = await database.query(
      `SELECT b.id, e.organizer_id, e.title AS event_title FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.id = $1 AND b.vendor_id = $2 AND b.status NOT IN ('cancelled', 'rejected')`,
      [parsed.data.bookingId, req.vendor.id],
    );
    if (!booking.rows[0]) return res.status(404).json({ error: 'Active booking not found.' });
    const record = booking.rows[0];
    const result = await database.inTransaction(async (tx) => {
      const saved = await tx.query(
        `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [req.platformUser.id, record.organizer_id, record.id, `Update: ${record.event_title}`.slice(0, 180), parsed.data.body],
      );
      await notify(tx, {
        userId: record.organizer_id, title: 'New vendor message',
        message: `New message about ${record.event_title}.`, type: 'booking',
        relatedType: 'booking', relatedId: record.id, actorId: req.platformUser.id,
      });
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'vendor.message_sent', entityType: 'booking',
        entityId: record.id, details: { messageId: saved.rows[0].id },
      });
      return saved.rows[0].id;
    });
    return res.status(201).json({ data: { id: Number(result), bookingId: Number(record.id), event: record.event_title } });
  });

  router.post('/messages/:id/read', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid message ID is required.' });
    const updated = await database.query(
      `UPDATE messages m SET read_at = COALESCE(m.read_at, NOW())
       FROM bookings b
       WHERE m.id = $1 AND m.recipient_id = $2 AND m.booking_id = b.id AND b.vendor_id = $3
       RETURNING m.id`,
      [id.data, req.platformUser.id, req.vendor.id],
    );
    if (!updated.rows.length) return res.status(404).json({ error: 'Message not found.' });
    return res.json({ data: { id: id.data, read: true } });
  });

  router.get('/reviews', async (req, res) => {
    const result = await database.query(
      `SELECT r.id, r.rating, r.comment, r.status, r.created_at, u.full_name AS customer_name
       FROM reviews r JOIN bookings b ON b.id = r.booking_id
       JOIN events e ON e.id = b.event_id JOIN users u ON u.id = e.organizer_id
       WHERE b.vendor_id = $1 ORDER BY r.created_at DESC`,
      [req.vendor.id],
    );
    return respond(res, result.rows.map((row) => ({
      id: Number(row.id), customer: row.customer_name, rating: Number(row.rating),
      comment: row.comment || '', response: null, status: row.status, createdAt: row.created_at,
    })));
  });

  router.post('/reviews/:id/report', async (req, res) => {
    const id = parseId(req.params.id);
    const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'A valid report reason is required.' });
    const review = await database.query(
      `SELECT r.id FROM reviews r JOIN bookings b ON b.id = r.booking_id
       WHERE r.id = $1 AND b.vendor_id = $2`,
      [id.data, req.vendor.id],
    );
    if (!review.rows.length) return res.status(404).json({ error: 'Review not found.' });
    await database.inTransaction(async (tx) => {
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'vendor.review_reported', entityType: 'review',
        entityId: id.data, details: { reason: parsed.data.reason },
      });
      await notifyAdminEvent(tx, 'review.reported', {
        entityId: id.data,
        actorId: req.platformUser.id,
      });
    });
    return res.status(202).json({ data: { id: id.data, status: 'reported' } });
  });

  router.get('/reports', async (req, res) => {
    const parsed = z.object({
      serviceId: z.coerce.number().int().positive().optional(),
      status: z.enum(['requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress', 'completed', 'rejected', 'cancelled']).optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success || (parsed.data.dateFrom && !isValidDate(parsed.data.dateFrom))
      || (parsed.data.dateTo && !isValidDate(parsed.data.dateTo))
      || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Report filters are invalid.' });
    }
    if (parsed.data.serviceId) {
      const service = await database.query('SELECT id FROM services WHERE id = $1 AND vendor_id = $2', [parsed.data.serviceId, req.vendor.id]);
      if (!service.rows.length) return res.status(404).json({ error: 'Service not found.' });
    }
    const bookingValues = [req.vendor.id];
    const bookingFilters = ['b.vendor_id = $1'];
    const paymentValues = [req.vendor.id];
    const paymentFilters = ['b.vendor_id = $1', "p.status = 'paid'"];
    if (parsed.data.serviceId) {
      bookingValues.push(parsed.data.serviceId);
      paymentValues.push(parsed.data.serviceId);
      bookingFilters.push(`b.service_id = $${bookingValues.length}`);
      paymentFilters.push(`b.service_id = $${paymentValues.length}`);
    }
    if (parsed.data.status) {
      bookingValues.push(parsed.data.status);
      bookingFilters.push(`b.status = $${bookingValues.length}`);
    }
    if (parsed.data.dateFrom) {
      bookingValues.push(parsed.data.dateFrom);
      paymentValues.push(parsed.data.dateFrom);
      bookingFilters.push(`e.start_date >= $${bookingValues.length}::date`);
      paymentFilters.push(`p.created_at >= $${paymentValues.length}::date`);
    }
    if (parsed.data.dateTo) {
      bookingValues.push(parsed.data.dateTo);
      paymentValues.push(parsed.data.dateTo);
      bookingFilters.push(`e.start_date < ($${bookingValues.length}::date + INTERVAL '1 day')`);
      paymentFilters.push(`p.created_at < ($${paymentValues.length}::date + INTERVAL '1 day')`);
    }
    const [services, bookings, earnings, servicePerformance] = await Promise.all([
      database.query('SELECT id, title FROM services WHERE vendor_id = $1', [req.vendor.id]),
      database.query(
        `SELECT b.status, b.service_description
         FROM bookings b JOIN events e ON e.id = b.event_id WHERE ${bookingFilters.join(' AND ')}`,
        bookingValues,
      ),
      database.query(
        `SELECT TO_CHAR(p.created_at, 'YYYY-MM') AS month, SUM(p.amount) AS total
         FROM payments p JOIN bookings b ON b.id = p.booking_id
         WHERE ${paymentFilters.join(' AND ')}
         GROUP BY TO_CHAR(p.created_at, 'YYYY-MM') ORDER BY month`,
        paymentValues,
      ),
      database.query(
        `SELECT b.service_description AS service, b.currency,
                COUNT(*)::int AS bookings,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress', 'completed'))::int AS confirmed_bookings,
                COALESCE(SUM(b.quoted_amount), 0) AS quoted_value
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE ${bookingFilters.join(' AND ')}
         GROUP BY b.service_description, b.currency
         ORDER BY bookings DESC, service
         LIMIT 10`,
        bookingValues,
      ),
    ]);
    const counts = new Map();
    for (const booking of bookings.rows) {
      counts.set(booking.service_description, (counts.get(booking.service_description) || 0) + 1);
    }
    return respond(res, {
      totalListings: services.rows.length,
      bookingStatus: bookings.rows.reduce((result, booking) => {
        result[booking.status] = (result[booking.status] || 0) + 1;
        return result;
      }, {}),
      earningsByDate: Object.fromEntries(earnings.rows.map((row) => [row.month, Number(row.total || 0)])),
      popularServices: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name]) => name),
      servicePerformance: servicePerformance.rows.map((row) => ({
        service: row.service,
        currency: String(row.currency || 'ETB').trim(),
        bookings: Number(row.bookings || 0),
        confirmedBookings: Number(row.confirmed_bookings || 0),
        quotedValue: Number(row.quoted_value || 0),
      })),
    });
  });

  router.get('/account', (req, res) => respond(res, {
    fullName: req.platformUser.full_name,
    email: req.platformUser.email,
    phone: req.platformUser.phone,
    role: 'Vendor',
    status: req.platformUser.status,
  }));

  router.patch('/account', async (req, res) => {
    const parsed = z.object({
      fullName: z.string().trim().min(2).max(160),
      phone: phoneSchema.default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    const phone = parsed.data.phone || null;
    try {
      await database.inTransaction(async (tx) => {
        if (phone) {
          const duplicate = await tx.query(
            'SELECT id FROM users WHERE phone = $1 AND id <> $2 LIMIT 1',
            [phone, req.platformUser.id],
          );
          if (duplicate.rows.length) throw httpError('That phone number is already in use.', 409);
        }
        await tx.query(
          'UPDATE users SET full_name = $1, phone = $2 WHERE id = $3',
          [parsed.data.fullName, phone, req.platformUser.id],
        );
        await writeAudit(tx, req, {
          actorId: req.platformUser.id, action: 'vendor.account_updated', entityType: 'user',
          entityId: req.platformUser.id, details: { fields: ['full_name', 'phone'] },
        });
      });
    } catch (error) {
      if (error.code === '23505' && error.constraint === 'uq_users_phone') {
        throw httpError('That phone number is already in use.', 409);
      }
      throw error;
    }
    return res.json({ data: {
      fullName: parsed.data.fullName, email: req.platformUser.email,
      phone, role: 'Vendor',
    } });
  });

  router.post('/account/password', asyncHandler(async (req, res) => {
    const parsed = z.object({
      currentPassword: z.string().min(1).max(256),
      newPassword: z.string().min(1).max(128),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Provide your current password and a valid new password.' });
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return res.status(400).json({ error: 'Choose a new password different from your current password.' });
    }
    const passwordSettings = await loadSystemSettings(database, SYSTEM_PASSWORD_POLICY_KEYS);
    const passwordPolicyError = validateSystemPassword(parsed.data.newPassword, passwordSettings);
    if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError, field: 'newPassword' });
    const tokenHash = hashToken(req.cookies.platform_session);
    await database.inTransaction(async (tx) => {
      const account = await tx.query('SELECT password_hash FROM users WHERE id = $1 FOR UPDATE', [req.platformUser.id]);
      if (!account.rows[0] || !await bcrypt.compare(parsed.data.currentPassword, account.rows[0].password_hash)) {
        throw httpError('The current password is incorrect.', 400);
      }
      const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
      await tx.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, req.platformUser.id]);
      await tx.query('DELETE FROM user_sessions WHERE user_id = $1 AND token_hash <> $2', [req.platformUser.id, tokenHash]);
      await writeAudit(tx, req, {
        actorId: req.platformUser.id, action: 'vendor.password_changed', entityType: 'user',
        entityId: req.platformUser.id, details: { otherSessionsInvalidated: true },
      });
    });
    return res.json({ message: 'Password changed. Other account sessions have been signed out.' });
  }));

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Uploaded file exceeds the maximum permitted size.' });
    }
    if (Number.isInteger(error.status)) return res.status(error.status).json({ error: error.expose ? error.message : 'The request could not be completed.' });
    return next(error);
  });
  return router;
}

function mapPackage(row) {
  return {
    id: Number(row.id), serviceId: Number(row.service_id), name: row.name,
    description: row.description || '', price: Number(row.price || 0), currency: row.currency,
    includedFeatures: row.included_features || [], extras: row.extras || [],
    minimumBooking: Number(row.minimum_booking), isActive: Boolean(row.is_active),
  };
}

function isValidDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

