import express from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { auditSeverityForAction, sanitizeAuditDetails } from '../lib/security.js';
import { getRequestId } from '../lib/requestContext.js';
import { requirePermission } from '../middleware/rbac.js';
import { isValidCategoryName } from '../lib/categoryName.js';
import { createR2ObjectKey, MAX_PROFILE_PHOTO_BYTES, sha256Hex, validateProfilePhoto } from '../lib/profilePhoto.js';

const vendorStatuses = ['pending', 'under_review', 'information_requested', 'verified', 'rejected', 'suspended'];
const serviceStatuses = ['pending', 'approved', 'rejected', 'archived'];
const idSchema = z.coerce.number().int().positive();
const optionalCategoryId = z.preprocess(
  (value) => value === '' || value === null ? null : value,
  z.coerce.number().int().positive().nullable().optional(),
);
const optionalServicePrice = z.preprocess(
  (value) => value === '' || value === null ? null : value,
  z.coerce.number().finite().min(0).max(9999999999.99)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, 'Prices may have at most two decimal places.')
    .nullable().optional(),
);
const serviceFieldsSchema = z.object({
  title: z.string().trim().min(2).max(180),
  description: z.string().trim().max(10000).optional().default(''),
  categoryId: optionalCategoryId,
  price: optionalServicePrice,
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
}).strict();
const serviceListSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  q: z.string().trim().max(120).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  status: z.enum(serviceStatuses).optional(),
  minPrice: z.coerce.number().finite().min(0).optional(),
  maxPrice: z.coerce.number().finite().min(0).optional(),
  featured: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  sortBy: z.enum(['id', 'title', 'category', 'provider', 'price', 'status', 'is_featured', 'created_at']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict().superRefine((filters, context) => {
  if (filters.minPrice !== undefined && filters.maxPrice !== undefined && filters.maxPrice < filters.minPrice) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['maxPrice'], message: 'Maximum price must be greater than or equal to minimum price.' });
  }
});
const serviceCreateSchema = serviceFieldsSchema.extend({
  vendorId: z.coerce.number().int().positive(),
}).strict();
const serviceRejectSchema = z.object({
  reason: z.string().trim().min(5).max(1000),
}).strict();
const serviceFeaturedSchema = z.object({
  is_featured: z.boolean(),
}).strict();
const serviceImageParser = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: MAX_PROFILE_PHOTO_BYTES,
});
const vendorListSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(12),
  q: z.string().trim().max(120).optional(),
  status: z.enum(vendorStatuses).optional(),
  accountStatus: z.enum(['active', 'suspended', 'pending']).optional(),
  categoryId: z.coerce.number().int().positive().optional(),
}).strict();
const vendorStatusSchema = z.object({
  status: z.enum(['under_review', 'verified', 'rejected', 'information_requested', 'suspended']),
  reason: z.string().trim().min(5).max(1000),
}).strict();
const categoryListSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive', '1', '0']).optional(),
  sortBy: z.enum(['id', 'name', 'display_order', 'service_count', 'vendor_count', 'event_count', 'is_active', 'created_at']).default('display_order'),
  sortDirection: z.enum(['asc', 'desc']).default('asc'),
}).strict();
const categoryFieldsSchema = z.object({
  name: z.string().trim().min(3).max(60)
    .refine(isValidCategoryName, 'Enter a valid category name.'),
  description: z.string().trim().max(500).nullable().optional(),
  display_order: z.coerce.number().int().min(0).max(100000).default(0),
}).strict();
const categoryStatusSchema = z.object({ is_active: z.boolean() }).strict();
const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
const categoryImageParser = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: 5 * 1024 * 1024,
});

function sendValidationError(res, error) {
  return res.status(400).json({
    error: 'Invalid request data.',
    details: error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function statusError(message, status) {
  return Object.assign(new Error(message), { status });
}

function serviceFilters(parsed) {
  const conditions = [];
  const values = [];
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  if (parsed.status === 'archived') {
    conditions.push("s.status = 'archived'");
  } else {
    conditions.push("s.status <> 'archived'");
    if (parsed.status) conditions.push(`s.approval_status = ${bind(parsed.status)}`);
  }
  if (parsed.categoryId) conditions.push(`s.category_id = ${bind(parsed.categoryId)}`);
  if (parsed.q) {
    const term = bind(`%${parsed.q}%`);
    conditions.push(`(s.title ILIKE ${term} OR COALESCE(sc.name, '') ILIKE ${term}
      OR COALESCE(vp.business_name, '') ILIKE ${term} OR COALESCE(u.full_name, '') ILIKE ${term})`);
  }
  if (parsed.minPrice !== undefined) conditions.push(`s.price >= ${bind(parsed.minPrice)}`);
  if (parsed.maxPrice !== undefined) conditions.push(`s.price <= ${bind(parsed.maxPrice)}`);
  if (parsed.featured !== undefined) conditions.push(`s.is_featured = ${bind(parsed.featured)}`);
  if (parsed.featured === true) {
    conditions.push(`s.status = 'active' AND s.approval_status = 'approved'
      AND vp.verification_status = 'verified' AND u.status = 'active'
      AND (s.category_id IS NULL OR sc.id IS NOT NULL)`);
  }
  return { where: `WHERE ${conditions.join(' AND ')}`, values };
}

async function loadAdminService(database, id, { history = false } = {}) {
  const result = await database.query(
    `SELECT s.id, s.vendor_id, s.category_id, s.title, s.description, s.price, s.currency,
            s.status, s.approval_status, s.rejection_reason, s.reviewed_at, s.is_featured,
            s.created_at, s.updated_at, vp.business_name, vp.verification_status,
            u.status AS provider_status, u.full_name AS provider_name, u.email AS provider_email, u.phone AS provider_phone,
            sc.name AS category, media.id AS image_media_id, media.content_type AS image_content_type,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.service_id = s.id) AS booking_count
     FROM services s
     JOIN vendor_profiles vp ON vp.id = s.vendor_id
     JOIN users u ON u.id = vp.user_id
     LEFT JOIN service_categories sc ON sc.id = s.category_id
     LEFT JOIN LATERAL (
       SELECT id, content_type FROM vendor_media
       WHERE service_id = s.id AND media_type = 'service'
       ORDER BY created_at DESC, id DESC LIMIT 1
     ) media ON TRUE
     WHERE s.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) return null;
  const service = {
    ...row,
    id: Number(row.id),
    vendor_id: Number(row.vendor_id),
    category_id: row.category_id === null ? null : Number(row.category_id),
    price: row.price === null ? null : Number(row.price),
    booking_count: Number(row.booking_count || 0),
    is_featured: Boolean(row.is_featured),
    image: row.image_media_id ? `/api/admin/services/${Number(row.id)}/media/${Number(row.image_media_id)}` : null,
  };
  if (!history) return service;
  const changes = await database.query(
    `SELECT a.action, a.details, a.created_at, u.full_name AS actor_name
     FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
     WHERE a.entity_type = 'service' AND a.entity_id = $1
     ORDER BY a.created_at DESC, a.id DESC LIMIT 30`,
    [String(id)],
  );
  return { ...service, history: changes.rows };
}

async function writeAudit(executor, { actorId, action, entityType, entityId, details, ip }) {
  await executor.query(
    `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'success', $8)`,
    [
      actorId,
      action,
      entityType,
      entityId === null || entityId === undefined ? null : String(entityId),
      JSON.stringify(sanitizeAuditDetails(details)),
      ip || null,
      getRequestId(),
      auditSeverityForAction(action),
    ],
  );
}

async function assertCategoryNameAvailable(executor, name, categoryId = null) {
  await executor.query('SELECT pg_advisory_xact_lock(hashtext(LOWER(BTRIM($1)))::bigint)', [name]);
  const result = await executor.query(
    `SELECT id FROM service_categories
     WHERE LOWER(BTRIM(name)) = LOWER(BTRIM($1)) AND ($2::bigint IS NULL OR id <> $2)
     LIMIT 1`,
    [name, categoryId],
  );
  if (result.rows[0]) throw statusError('A category with this name already exists.', 409);
}

async function notifyVendor(transaction, { userId, vendorId, actorId, historyId, status, reason }) {
  const messages = {
    under_review: ['Provider application under review', 'Your provider application is now under review.'],
    verified: ['Provider application approved', 'Your provider application has been approved.'],
    rejected: ['Provider application update', `Your provider application was not approved: ${reason}`],
    information_requested: ['More information requested', `Please provide additional information for your vendor application: ${reason}`],
    suspended: ['Provider account suspended', `Your provider account has been suspended: ${reason}`],
  }[status];
  if (!messages) return;

  const inserted = await transaction.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, 'vendor_verification', 'vendor', $4, $5, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, messages[0], messages[1], String(vendorId), `vendor-status:${vendorId}:${historyId}`],
  );
  if (inserted.rows[0]) {
    await transaction.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [inserted.rows[0].id, actorId, JSON.stringify({ source: 'vendor_verification', channel: 'in_app' })],
    );
  }
}

async function updateVendorVerification(database, { vendorId, actorId, status, reason, ip }) {
  return database.inTransaction(async (transaction) => {
    const result = await transaction.query(
      'SELECT id, user_id, verification_status FROM vendor_profiles WHERE id = $1 FOR UPDATE',
      [vendorId],
    );
    const vendor = result.rows[0];
    if (!vendor) throw statusError('Provider application not found.', 404);
    if (Number(vendor.user_id) === Number(actorId)) {
      throw statusError('Administrators cannot review their own provider applications.', 403);
    }

    const allowedTransitions = {
      pending: ['under_review'],
      under_review: ['verified', 'rejected', 'information_requested'],
      information_requested: ['under_review'],
      verified: ['suspended'],
      suspended: ['verified'],
      rejected: [],
    };
    if (!(allowedTransitions[vendor.verification_status] || []).includes(status)) {
      throw statusError(`Cannot change vendor application from ${vendor.verification_status} to ${status}.`, 409);
    }

    await transaction.query(
      `UPDATE vendor_profiles
       SET verification_status = $1, verification_reason = $3,
           verified_at = CASE WHEN $2::text = 'verified' THEN NOW()
                              WHEN $2::text = 'rejected' THEN NULL ELSE verified_at END
       WHERE id = $4`,
      [status, status, reason, vendorId],
    );
    const history = await transaction.query(
      `INSERT INTO vendor_verification_history (vendor_id, actor_id, from_status, to_status, reason)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [vendorId, actorId, vendor.verification_status, status, reason],
    );
    await notifyVendor(transaction, {
      userId: vendor.user_id,
      vendorId,
      actorId,
      historyId: history.rows[0].id,
      status,
      reason,
    });
    await writeAudit(transaction, {
      actorId,
      action: `vendor.${status}`,
      entityType: 'vendor',
      entityId: vendorId,
      details: { from: vendor.verification_status, to: status, reason },
      ip,
    });
    return { id: vendorId, verification_status: status, previous_status: vendor.verification_status };
  });
}

export function createPostgresAdminCatalogRouter({ database, storage = null }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/vendor-verification', requirePermission('vendors.verify'), async (req, res, next) => {
    const parsed = vendorListSchema.safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { page, pageSize, q, status, accountStatus, categoryId } = parsed.data;
    const clauses = [];
    const values = [];
    if (status) {
      values.push(status);
      clauses.push(`vp.verification_status = $${values.length}`);
    }
    if (accountStatus) {
      values.push(accountStatus);
      clauses.push(`u.status = $${values.length}`);
    }
    if (categoryId) {
      values.push(categoryId);
      clauses.push(`vp.category_id = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      const search = `$${values.length}`;
      values.push(q);
      const idSearch = `$${values.length}`;
      clauses.push(`(vp.business_name ILIKE ${search} OR u.full_name ILIKE ${search}
        OR u.email ILIKE ${search} OR COALESCE(u.phone, '') ILIKE ${search} OR vp.id::text = ${idSearch})`);
    }
    clauses.push(`NOT (
      COALESCE(u.email, '') ~* '[.]test$'
      OR COALESCE(u.full_name, '') ~* '^(fixture|benchmark|integration|test|catalog integration|demo)([[:space:][:punct:]]|$)'
    )`);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    try {
      const [count, rows, statusRows] = await Promise.all([
        database.query(
          `SELECT COUNT(*) AS total FROM vendor_profiles vp JOIN users u ON u.id = vp.user_id ${where}`,
          values,
        ),
        database.query(
          `SELECT vp.id, vp.user_id, vp.business_name, vp.category_id, sc.name AS category_name,
                  vp.city, vp.address, vp.website, vp.description, vp.verification_status,
                  vp.is_featured, vp.verification_reason, vp.verified_at, vp.created_at,
                  u.full_name AS owner_name, u.email, u.phone, u.status AS account_status,
                  u.last_login_at,
                  (SELECT COUNT(*) FROM vendor_verification_documents d WHERE d.vendor_id = vp.id)::int AS document_count
           FROM vendor_profiles vp
           JOIN users u ON u.id = vp.user_id
           LEFT JOIN service_categories sc ON sc.id = vp.category_id
           ${where}
           ORDER BY vp.created_at DESC, vp.id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, (page - 1) * pageSize],
        ),
        database.query(
          `SELECT vp.verification_status, COUNT(*)::int AS total
           FROM vendor_profiles vp JOIN users u ON u.id = vp.user_id
           WHERE NOT (
             COALESCE(u.email, '') ~* '[.]test$'
             OR COALESCE(u.full_name, '') ~* '^(fixture|benchmark|integration|test|catalog integration|demo)([[:space:][:punct:]]|$)'
           )
           GROUP BY vp.verification_status`,
        ),
      ]);
      const counts = Object.fromEntries(vendorStatuses.map((key) => [key, 0]));
      for (const row of statusRows.rows) counts[row.verification_status] = Number(row.total);
      const total = Number(count.rows[0]?.total || 0);
      return res.json({
        data: rows.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          user_id: Number(row.user_id),
          document_count: Number(row.document_count),
        })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        counts,
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/vendor-verification/:id', requirePermission('vendors.verify'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Vendor application ID is invalid.' });
    try {
      const result = await database.query(
        `SELECT vp.id, vp.user_id, vp.business_name, vp.category_id, sc.name AS category_name,
                vp.city, vp.address, vp.website, vp.description, vp.verification_status,
                vp.is_featured, vp.verification_reason, vp.verified_at, vp.created_at,
                u.full_name AS owner_name, u.email, u.phone, u.status AS account_status,
                u.last_login_at
         FROM vendor_profiles vp
         JOIN users u ON u.id = vp.user_id
         LEFT JOIN service_categories sc ON sc.id = vp.category_id
         WHERE vp.id = $1`,
        [id.data],
      );
      const vendor = result.rows[0];
      if (!vendor) return res.status(404).json({ error: 'Provider application not found.' });
      const [documents, history] = await Promise.all([
        database.query(
          `SELECT id, original_name, content_type, file_size, created_at,
                  document_type, document_number, expiration_date
           FROM vendor_verification_documents WHERE vendor_id = $1 ORDER BY created_at DESC, id DESC`,
          [id.data],
        ),
        database.query(
          `SELECT h.id, h.from_status, h.to_status, h.reason, h.created_at, u.full_name AS actor_name
           FROM vendor_verification_history h
           LEFT JOIN users u ON u.id = h.actor_id
           WHERE h.vendor_id = $1 ORDER BY h.created_at DESC, h.id DESC`,
          [id.data],
        ),
      ]);
      return res.json({ data: { ...vendor, documents: documents.rows, history: history.rows } });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/vendor-verification/:id/documents/:documentId', requirePermission('vendors.verify'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const documentId = idSchema.safeParse(req.params.documentId);
    if (!id.success || !documentId.success) {
      return res.status(400).json({ error: 'Vendor document ID is invalid.' });
    }
    try {
      const result = await database.query(
        `SELECT original_name, content_type, content
         FROM vendor_verification_documents WHERE id = $1 AND vendor_id = $2`,
        [documentId.data, id.data],
      );
      const document = result.rows[0];
      if (!document) return res.status(404).json({ error: 'Vendor verification document not found.' });
      const safeName = String(document.original_name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 180) || 'verification-document';
      res.set({
        'Content-Type': document.content_type,
        'Content-Disposition': `attachment; filename="${safeName}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.send(document.content);
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/vendor-verification/:id/status', requirePermission('vendors.verify'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = vendorStatusSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Provide a valid status and a verification reason of at least 5 characters.' });
    }
    try {
      const result = await updateVendorVerification(database, {
        vendorId: id.data,
        actorId: req.admin.id,
        status: parsed.data.status,
        reason: parsed.data.reason,
        ip: req.ip,
      });
      return res.json({ data: result });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/vendors/:id/featured', requirePermission('vendors.verify'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.object({ is_featured: z.boolean() }).strict().safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Provide a valid vendor ID and featured status.' });
    try {
      const result = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, verification_status, is_featured FROM vendor_profiles WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const vendor = selected.rows[0];
        if (!vendor) throw statusError('Vendor not found.', 404);
        if (parsed.data.is_featured && vendor.verification_status !== 'verified') {
          throw statusError('Only verified vendors can be featured.', 409);
        }
        await transaction.query('UPDATE vendor_profiles SET is_featured = $1 WHERE id = $2', [parsed.data.is_featured, id.data]);
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: parsed.data.is_featured ? 'vendor.featured' : 'vendor.unfeatured',
          entityType: 'vendor',
          entityId: id.data,
          details: { is_featured: parsed.data.is_featured },
          ip: req.ip,
        });
        return { id: id.data, is_featured: parsed.data.is_featured };
      });
      return res.json({ data: result });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/services/options', requirePermission('services.view'), async (_req, res, next) => {
    try {
      const [providers, categories] = await Promise.all([
        database.query(
          `SELECT vp.id, vp.business_name, vp.verification_status,
                  u.full_name AS provider_name, u.email
           FROM vendor_profiles vp JOIN users u ON u.id = vp.user_id
           WHERE u.status = 'active'
           ORDER BY vp.business_name, vp.id`,
        ),
        database.query(
          `SELECT id, name FROM service_categories
           WHERE is_active = TRUE ORDER BY display_order, name`,
        ),
      ]);
      return res.json({
        statuses: serviceStatuses,
        providers: providers.rows.map((provider) => ({ ...provider, id: Number(provider.id) })),
        categories: categories.rows.map((category) => ({ ...category, id: Number(category.id) })),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/services', requirePermission('services.view'), async (req, res, next) => {
    const parsed = serviceListSchema.safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { page, pageSize, sortBy, sortDirection } = parsed.data;
    const { where, values } = serviceFilters(parsed.data);
    const orderColumns = {
      id: 's.id',
      title: 's.title',
      category: 'sc.name',
      provider: 'vp.business_name',
      price: 's.price',
      status: 's.approval_status',
      is_featured: 's.is_featured',
      created_at: 's.created_at',
    };
    try {
      const [count, rows, summary] = await Promise.all([
        database.query(
          `SELECT COUNT(*)::int AS total
           FROM services s
           JOIN vendor_profiles vp ON vp.id = s.vendor_id
           JOIN users u ON u.id = vp.user_id
           LEFT JOIN service_categories sc ON sc.id = s.category_id
           ${where}`,
          values,
        ),
        database.query(
          `SELECT s.id, s.vendor_id, s.category_id, s.title, s.description, s.price, s.currency,
                  s.status, s.approval_status, s.rejection_reason, s.reviewed_at, s.is_featured,
                  s.created_at, s.updated_at, vp.business_name, vp.verification_status,
                  u.status AS provider_status, u.full_name AS provider_name, sc.name AS category,
                  media.id AS image_media_id, COUNT(DISTINCT b.id)::int AS booking_count
           FROM services s
           JOIN vendor_profiles vp ON vp.id = s.vendor_id
           JOIN users u ON u.id = vp.user_id
           LEFT JOIN service_categories sc ON sc.id = s.category_id
           LEFT JOIN bookings b ON b.service_id = s.id
           LEFT JOIN LATERAL (
             SELECT id FROM vendor_media
             WHERE service_id = s.id AND media_type = 'service'
             ORDER BY created_at DESC, id DESC LIMIT 1
           ) media ON TRUE
           ${where}
           GROUP BY s.id, vp.id, u.id, sc.id, media.id
           ORDER BY ${orderColumns[sortBy]} ${sortDirection.toUpperCase()}, s.id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, (page - 1) * pageSize],
        ),
        database.query(
          `SELECT
             COUNT(*) FILTER (WHERE s.status <> 'archived')::int AS total,
             COUNT(*) FILTER (WHERE s.status <> 'archived' AND s.approval_status = 'approved')::int AS approved,
             COUNT(*) FILTER (WHERE s.status <> 'archived' AND s.approval_status = 'pending')::int AS pending,
             COUNT(*) FILTER (WHERE s.status <> 'archived' AND s.approval_status = 'rejected')::int AS rejected,
             COUNT(*) FILTER (WHERE s.status = 'active' AND s.approval_status = 'approved'
               AND vp.verification_status = 'verified' AND u.status = 'active'
               AND (s.category_id IS NULL OR sc.id IS NOT NULL) AND s.is_featured)::int AS featured
           FROM services s
           JOIN vendor_profiles vp ON vp.id = s.vendor_id
           JOIN users u ON u.id = vp.user_id
           LEFT JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE`,
        ),
      ]);
      const total = Number(count.rows[0]?.total || 0);
      const items = rows.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          vendor_id: Number(row.vendor_id),
          category_id: row.category_id === null ? null : Number(row.category_id),
          price: row.price === null ? null : Number(row.price),
          booking_count: Number(row.booking_count || 0),
          is_featured: Boolean(row.is_featured),
          image: row.image_media_id ? `/api/admin/services/${Number(row.id)}/media/${Number(row.image_media_id)}` : null,
        }));
      return res.json({
        items,
        total,
        page,
        pageSize,
        summary: Object.fromEntries(Object.entries(summary.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/services/:id', requirePermission('services.view'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    try {
      const service = await loadAdminService(database, id.data, { history: true });
      if (!service) return res.status(404).json({ error: 'Service not found.' });
      return res.json({ data: service });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/services', requirePermission('services.create'), async (req, res, next) => {
    const parsed = serviceCreateSchema.safeParse(req.body || {});
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { title, description = '', categoryId = null, price = null, currency = 'ETB', vendorId } = parsed.data;
    try {
      const createdId = await database.inTransaction(async (transaction) => {
        const provider = await transaction.query(
          `SELECT vp.id FROM vendor_profiles vp JOIN users u ON u.id = vp.user_id
           WHERE vp.id = $1 AND u.status = 'active' FOR UPDATE OF vp`,
          [vendorId],
        );
        if (!provider.rows[0]) throw statusError('Choose an active provider with a valid vendor profile.', 400);
        if (categoryId !== null) {
          const category = await transaction.query(
            'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
            [categoryId],
          );
          if (!category.rows[0]) throw statusError('Choose an active service category.', 400);
        }
        const inserted = await transaction.query(
          `INSERT INTO services
             (vendor_id, category_id, title, description, price, currency, status, approval_status)
           VALUES ($1, $2, $3, $4, $5, $6, 'draft', 'pending') RETURNING id`,
          [vendorId, categoryId, title, description, price, currency],
        );
        const id = Number(inserted.rows[0].id);
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.created',
          entityType: 'service',
          entityId: id,
          details: { title, vendorId, categoryId, status: 'pending' },
          ip: req.ip,
        });
        return id;
      });
      return res.status(201).json({ data: { id: createdId } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/services/:id', requirePermission('services.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = serviceFieldsSchema.partial().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return id.success ? sendValidationError(res, parsed.error) : res.status(400).json({ error: 'Service ID is invalid.' });
    }
    const fields = Object.keys(parsed.data);
    if (!fields.length) return res.status(400).json({ error: 'Provide at least one editable service field.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, status FROM services WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const service = selected.rows[0];
        if (!service) throw statusError('Service not found.', 404);
        if (service.status === 'archived') throw statusError('Archived services cannot be edited.', 409);
        if (parsed.data.categoryId !== undefined && parsed.data.categoryId !== null) {
          const category = await transaction.query(
            'SELECT id FROM service_categories WHERE id = $1 AND is_active = TRUE',
            [parsed.data.categoryId],
          );
          if (!category.rows[0]) throw statusError('Choose an active service category.', 400);
        }
        const columns = {
          title: 'title',
          description: 'description',
          categoryId: 'category_id',
          price: 'price',
          currency: 'currency',
        };
        const assignments = fields.map((field, index) => `${columns[field]} = $${index + 1}`);
        assignments.push('updated_at = CURRENT_TIMESTAMP');
        await transaction.query(
          `UPDATE services SET ${assignments.join(', ')} WHERE id = $${fields.length + 1}`,
          [...fields.map((field) => parsed.data[field] ?? null), id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.updated',
          entityType: 'service',
          entityId: id.data,
          details: { fields },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.post('/services/:id/approve', requirePermission('services.approve'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    try {
      const service = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          `SELECT s.id, s.status, s.approval_status, vp.verification_status, u.status AS account_status
           FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
           JOIN users u ON u.id = vp.user_id WHERE s.id = $1 FOR UPDATE OF s`,
          [id.data],
        );
        const current = selected.rows[0];
        if (!current) throw statusError('Service not found.', 404);
        if (current.status === 'archived') throw statusError('Archived services cannot be approved.', 409);
        if (current.verification_status !== 'verified' || current.account_status !== 'active') {
          throw statusError('The provider must be active and verified before the service can be approved.', 409);
        }
        await transaction.query(
          `UPDATE services SET status = 'active', approval_status = 'approved',
             rejection_reason = NULL, reviewed_by = $1, reviewed_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
          [req.admin.id, id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.approved',
          entityType: 'service',
          entityId: id.data,
          details: { from: current.approval_status, to: 'approved' },
          ip: req.ip,
        });
        return { id: id.data, status: 'approved' };
      });
      return res.json({ data: service });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.post('/services/:id/reject', requirePermission('services.reject'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = serviceRejectSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.success ? 'Service ID is invalid.' : 'A rejection reason of at least 5 characters is required.' });
    }
    try {
      const service = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, status, approval_status FROM services WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const current = selected.rows[0];
        if (!current) throw statusError('Service not found.', 404);
        if (current.status === 'archived') throw statusError('Archived services cannot be rejected.', 409);
        await transaction.query(
          `UPDATE services SET status = 'draft', approval_status = 'rejected',
             rejection_reason = $1, is_featured = FALSE, reviewed_by = $2,
             reviewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [parsed.data.reason, req.admin.id, id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.rejected',
          entityType: 'service',
          entityId: id.data,
          details: { from: current.approval_status, to: 'rejected', reason: parsed.data.reason },
          ip: req.ip,
        });
        return { id: id.data, status: 'rejected' };
      });
      return res.json({ data: service });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.post('/services/:id/reconsider', requirePermission('services.approve'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    try {
      const service = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, status, approval_status FROM services WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const current = selected.rows[0];
        if (!current) throw statusError('Service not found.', 404);
        if (current.status === 'archived') throw statusError('Archived services cannot be reconsidered.', 409);
        if (current.approval_status !== 'rejected') throw statusError('Only rejected services can be reconsidered.', 409);
        await transaction.query(
          `UPDATE services SET status = 'draft', approval_status = 'pending',
             is_featured = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.reconsidered',
          entityType: 'service',
          entityId: id.data,
          details: { from: 'rejected', to: 'pending' },
          ip: req.ip,
        });
        return { id: id.data, status: 'pending' };
      });
      return res.json({ data: service });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/services/:id/featured', requirePermission('services.publish'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = serviceFeaturedSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Provide a valid service ID and featured status.' });
    try {
      const result = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          `SELECT s.id, s.status, s.approval_status, s.is_featured, s.category_id,
                  sc.id AS active_category_id,
                  vp.verification_status, u.status AS account_status
           FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
           JOIN users u ON u.id = vp.user_id
           LEFT JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE
           WHERE s.id = $1 FOR UPDATE OF s`,
          [id.data],
        );
        const service = selected.rows[0];
        if (!service) throw statusError('Service not found.', 404);
        if (parsed.data.is_featured && (
          service.status !== 'active' || service.approval_status !== 'approved'
          || service.verification_status !== 'verified' || service.account_status !== 'active'
          || (service.category_id !== null && !service.active_category_id)
        )) {
          throw statusError('Only approved services from active, verified providers with an active category can be featured.', 409);
        }
        await transaction.query(
          'UPDATE services SET is_featured = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
          [parsed.data.is_featured, id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: parsed.data.is_featured ? 'service.featured' : 'service.unfeatured',
          entityType: 'service',
          entityId: id.data,
          details: { is_featured: parsed.data.is_featured },
          ip: req.ip,
        });
        return { id: id.data, is_featured: parsed.data.is_featured };
      });
      return res.json({ data: result });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.delete('/services/:id', requirePermission('services.delete'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, status, title FROM services WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const service = selected.rows[0];
        if (!service) throw statusError('Service not found.', 404);
        if (service.status === 'archived') return;
        await transaction.query(
          `UPDATE services SET status = 'archived', is_featured = FALSE,
             updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
          [id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service.archived',
          entityType: 'service',
          entityId: id.data,
          details: { title: service.title, booking_history_preserved: true },
          ip: req.ip,
        });
      });
      return res.status(204).end();
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.put('/services/:id/image', requirePermission('services.edit'), serviceImageParser, async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const mimeType = String(req.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const validation = validateProfilePhoto(mimeType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const name = String(req.query.filename || 'service-image').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180);
    try {
      const selected = await database.query(
        'SELECT id, vendor_id, status FROM services WHERE id = $1',
        [id.data],
      );
      const service = selected.rows[0];
      if (!service) return res.status(404).json({ error: 'Service not found.' });
      if (service.status === 'archived') return res.status(409).json({ error: 'Archived services cannot be edited.' });
      const objectKey = storage ? createR2ObjectKey('vendor-media', service.vendor_id, mimeType) : null;
      if (storage) await storage.putObject({ key: objectKey, body: req.body, contentType: mimeType });
      try {
        const mediaId = await database.inTransaction(async (transaction) => {
          const inserted = await transaction.query(
            `INSERT INTO vendor_media
               (vendor_id, service_id, media_type, original_name, content_type, file_size, content, object_key, sha256)
             VALUES ($1, $2, 'service', $3, $4, $5, $6, $7, $8) RETURNING id`,
            [
              service.vendor_id,
              id.data,
              name || 'service-image',
              mimeType,
              req.body.length,
              storage ? null : req.body,
              objectKey,
              sha256Hex(req.body),
            ],
          );
          const newMediaId = Number(inserted.rows[0].id);
          await transaction.query('UPDATE services SET updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id.data]);
          await writeAudit(transaction, {
            actorId: req.admin.id,
            action: 'service.image_updated',
            entityType: 'service',
            entityId: id.data,
            details: { mediaId: newMediaId, contentType: mimeType, fileSize: req.body.length },
            ip: req.ip,
          });
          return newMediaId;
        });
        return res.json({ data: { id: id.data, mediaId } });
      } catch (error) {
        if (objectKey) {
          try {
            await storage.deleteObject({ key: objectKey });
          } catch {
            console.error('Failed to remove a new service image after its database update failed.');
          }
        }
        throw error;
      }
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.get('/services/:id/media/:mediaId', requirePermission('services.view'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const mediaId = idSchema.safeParse(req.params.mediaId);
    if (!id.success || !mediaId.success) return res.status(400).json({ error: 'Service image ID is invalid.' });
    try {
      const result = await database.query(
        `SELECT m.content, m.object_key, m.content_type, m.file_size
         FROM vendor_media m JOIN services s ON s.id = m.service_id
         WHERE m.id = $1 AND s.id = $2 AND m.media_type = 'service'`,
        [mediaId.data, id.data],
      );
      const media = result.rows[0];
      if (!media) return res.status(404).json({ error: 'Service image not found.' });
      res.set({
        'Content-Type': media.content_type,
        'Content-Length': media.file_size,
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (media.object_key) {
        if (!storage) return res.status(503).json({ error: 'Service image storage is not configured.' });
        const object = await storage.getObject({ key: media.object_key });
        return res.send(object.body);
      }
      return res.send(media.content);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/categories/:id/image', requirePermission('categories.view'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid category ID is required.' });
    try {
      const result = await database.query(
        'SELECT image, image_mime FROM service_categories WHERE id = $1',
        [id.data],
      );
      const category = result.rows[0];
      if (!category?.image) return res.status(404).json({ error: 'Category image not found.' });
      res.set({
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Type': category.image_mime,
        'Content-Disposition': 'inline',
      });
      return res.send(category.image);
    } catch (error) {
      return next(error);
    }
  });

  router.get('/categories/:id/history', requirePermission('categories.view'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = pageSchema.safeParse(req.query);
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Category or pagination filters are invalid.' });
    const { page, pageSize } = parsed.data;
    try {
      const [count, rows] = await Promise.all([
        database.query(
          `SELECT COUNT(*) AS total FROM audit_logs
           WHERE entity_id = $1 AND entity_type IN ('service_category', 'categories')`,
          [String(id.data)],
        ),
        database.query(
          `SELECT id, actor_id, action, entity_type, entity_id, details, created_at
           FROM audit_logs
           WHERE entity_id = $1 AND entity_type IN ('service_category', 'categories')
           ORDER BY id DESC LIMIT $2 OFFSET $3`,
          [String(id.data), pageSize, (page - 1) * pageSize],
        ),
      ]);
      return res.json({
        data: rows.rows,
        pagination: { page, pageSize, total: Number(count.rows[0]?.total || 0) },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/categories', requirePermission('categories.view'), async (req, res, next) => {
    const parsed = categoryListSchema.safeParse(req.query);
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { page, pageSize, q, status, sortBy, sortDirection } = parsed.data;
    const conditions = [];
    const values = [];
    if (q) {
      values.push(`%${q}%`);
      conditions.push(`(sc.name ILIKE $${values.length} OR COALESCE(sc.description, '') ILIKE $${values.length})`);
    }
    if (status) {
      values.push(status === 'active' || status === '1');
      conditions.push(`sc.is_active = $${values.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderColumns = {
      id: 'sc.id',
      name: 'sc.name',
      display_order: 'sc.display_order',
      service_count: 'service_count',
      vendor_count: 'vendor_count',
      event_count: 'event_count',
      is_active: 'sc.is_active',
      created_at: 'sc.created_at',
    };
    try {
      const [count, rows] = await Promise.all([
        database.query(`SELECT COUNT(*) AS total FROM service_categories sc ${where}`, values),
        database.query(
          `SELECT sc.id, sc.name, sc.description, sc.display_order, sc.image_mime, sc.is_active,
                  sc.created_at, sc.updated_at, COUNT(DISTINCT s.id)::int AS service_count,
                  COUNT(DISTINCT vp.id)::int AS vendor_count, COUNT(DISTINCT e.id)::int AS event_count
           FROM service_categories sc
           LEFT JOIN services s ON s.category_id = sc.id
           LEFT JOIN vendor_profiles vp ON vp.category_id = sc.id
           LEFT JOIN events e ON LOWER(BTRIM(e.event_type)) = LOWER(BTRIM(sc.name))
           ${where}
           GROUP BY sc.id
           ORDER BY ${orderColumns[sortBy]} ${sortDirection.toUpperCase()}, sc.id ASC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, (page - 1) * pageSize],
        ),
      ]);
      const total = Number(count.rows[0]?.total || 0);
      return res.json({
        data: rows.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          display_order: Number(row.display_order),
          service_count: Number(row.service_count),
          vendor_count: Number(row.vendor_count),
          event_count: Number(row.event_count),
          is_active: Boolean(row.is_active),
          image: row.image_mime ? `/api/admin/categories/${Number(row.id)}/image` : null,
        })),
        pagination: { page, pageSize, total },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/categories', requirePermission('categories.create'), async (req, res, next) => {
    const parsed = categoryFieldsSchema.safeParse(req.body || {});
    if (!parsed.success) return sendValidationError(res, parsed.error);
    const { name, description = null, display_order: displayOrder = 0 } = parsed.data;
    try {
      const id = await database.inTransaction(async (transaction) => {
        await assertCategoryNameAvailable(transaction, name);
        const created = await transaction.query(
          `INSERT INTO service_categories (name, description, display_order)
           VALUES ($1, $2, $3) RETURNING id`,
          [name, description || null, displayOrder],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.created',
          entityType: 'service_category',
          entityId: created.rows[0].id,
          details: { name, description: description || null, display_order: displayOrder },
          ip: req.ip,
        });
        return Number(created.rows[0].id);
      });
      return res.status(201).json({ data: { id } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'A category with this name already exists.' });
      return next(error);
    }
  });

  router.patch('/categories/:id/status', requirePermission('categories.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = categoryStatusSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Category ID or status is invalid.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name, is_active FROM service_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) throw statusError('Category not found.', 404);
        const from = Boolean(category.is_active);
        if (from === parsed.data.is_active) return;
        const usage = await transaction.query(
          'SELECT COUNT(*)::int AS service_count FROM services WHERE category_id = $1',
          [id.data],
        );
        await transaction.query(
          'UPDATE service_categories SET is_active = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
          [parsed.data.is_active, id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.status_changed',
          entityType: 'service_category',
          entityId: id.data,
          details: {
            name: category.name,
            from,
            to: parsed.data.is_active,
            service_count: Number(usage.rows[0]?.service_count || 0),
          },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data, is_active: parsed.data.is_active } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.patch('/categories/:id', requirePermission('categories.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = categoryFieldsSchema.partial().safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Category ID or update data is invalid.' });
    const fields = Object.keys(parsed.data);
    if (!fields.length) return res.status(400).json({ error: 'Provide at least one editable category field.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name, description, display_order FROM service_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) throw statusError('Category not found.', 404);
        if (parsed.data.name !== undefined) await assertCategoryNameAvailable(transaction, parsed.data.name, id.data);
        const before = Object.fromEntries(fields.map((field) => [field, category[field]]));
        const after = Object.fromEntries(fields.map((field) => [
          field,
          field === 'description' ? (parsed.data[field] || null) : parsed.data[field],
        ]));
        const setClauses = fields.map((field, index) => `${field} = $${index + 1}`);
        setClauses.push('updated_at = CURRENT_TIMESTAMP');
        await transaction.query(
          `UPDATE service_categories SET ${setClauses.join(', ')} WHERE id = $${fields.length + 1}`,
          [...fields.map((field) => after[field]), id.data],
        );
        let updatedEventCount = 0;
        if (parsed.data.name !== undefined && parsed.data.name !== category.name) {
          const updatedEvents = await transaction.query(
            `UPDATE events SET event_type = $1
             WHERE LOWER(BTRIM(event_type)) = LOWER(BTRIM($2))`,
            [parsed.data.name, category.name],
          );
          updatedEventCount = Number(updatedEvents.rowCount || 0);
        }
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.updated',
          entityType: 'service_category',
          entityId: id.data,
          details: { before, after, updated_event_count: updatedEventCount },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'A category with this name already exists.' });
      return next(error);
    }
  });

  router.delete('/categories/:id', requirePermission('categories.delete'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Category ID is invalid.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name FROM service_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) throw statusError('Category not found.', 404);
        const usage = await transaction.query(
          `SELECT
             (SELECT COUNT(*)::int FROM services WHERE category_id = $1) AS service_count,
             (SELECT COUNT(*)::int FROM vendor_profiles WHERE category_id = $1) AS vendor_count,
             (SELECT COUNT(*)::int FROM events WHERE LOWER(BTRIM(event_type)) = LOWER(BTRIM($2))) AS event_count`,
          [id.data, category.name],
        );
        const counts = usage.rows[0];
        if (Object.values(counts).some((count) => Number(count) > 0)) {
          throw statusError('This category is used by services, vendors, or events and cannot be deleted.', 409);
        }
        await transaction.query('DELETE FROM service_categories WHERE id = $1', [id.data]);
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.deleted',
          entityType: 'service_category',
          entityId: id.data,
          details: { name: category.name },
          ip: req.ip,
        });
      });
      return res.status(204).end();
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      if (error.code === '23503') return res.status(409).json({ error: 'This category is referenced by other records and cannot be deleted.' });
      return next(error);
    }
  });

  router.delete('/categories/:id/image', requirePermission('categories.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid category ID is required.' });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name, image_mime FROM service_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) throw statusError('Category not found.', 404);
        if (!category.image_mime) return;
        await transaction.query(
          'UPDATE service_categories SET image = NULL, image_mime = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
          [id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.image_removed',
          entityType: 'service_category',
          entityId: id.data,
          details: { name: category.name, from: category.image_mime, to: null },
          ip: req.ip,
        });
      });
      return res.status(204).end();
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  router.put('/categories/:id/image', requirePermission('categories.edit'), categoryImageParser, async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const mimeType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const validation = validateProfilePhoto(mimeType, req.body);
    if (!id.success) return res.status(400).json({ error: 'A valid category ID is required.' });
    if (!validation.valid) return res.status(400).json({ error: validation.error.replace('Profile photos', 'Category images') });
    try {
      await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name, image_mime FROM service_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) throw statusError('Category not found.', 404);
        await transaction.query(
          `UPDATE service_categories
           SET image = $1, image_mime = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3`,
          [req.body, mimeType, id.data],
        );
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'service_category.image_updated',
          entityType: 'service_category',
          entityId: id.data,
          details: { name: category.name, from: category.image_mime, to: mimeType, bytes: req.body.length },
          ip: req.ip,
        });
      });
      return res.json({ data: { id: id.data, image: `/api/platform/categories/${id.data}/image` } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      return next(error);
    }
  });

  return router;
}
