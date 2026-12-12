import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { hasPermission } from '../lib/rbac.js';
import {
  MAX_HOMEPAGE_CONTENT_IMAGE_BYTES,
  toHomepageContentRecord,
  validateHomepageContentImage,
} from '../lib/homepageContent.js';

const contentColumns = `
  id, title, short_description, full_description, category, event_date, event_location,
  display_position, status, is_featured, published_at, created_at, updated_at,
  image_data IS NOT NULL AS has_image, image_url, image_original_name, image_size
`;
const contentDetailColumns = `${contentColumns},
  (SELECT u.full_name FROM users u WHERE u.id = homepage_content.created_by) AS author_name`;
const contentListColumns = `
  id, title, short_description, category, event_date, event_location,
  display_position, status, is_featured, published_at, created_at, updated_at,
  image_data IS NOT NULL AS has_image, image_url, image_original_name, image_size,
  (SELECT u.full_name FROM users u WHERE u.id = homepage_content.created_by) AS author_name
`;
const publishedCondition = "status = 'published' AND is_featured = TRUE AND published_at IS NOT NULL AND published_at <= NOW() AND image_data IS NOT NULL";
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_HOMEPAGE_CONTENT_IMAGE_BYTES, files: 1 },
});
const idSchema = z.coerce.number().int().positive();
const emptyToNull = (value) => value === '' || value === undefined ? null : value;
const dateSchema = z.preprocess(
  emptyToNull,
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().refine((value) => {
    if (value === null) return true;
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'Enter a valid event date.'),
);
const publishedAtSchema = z.preprocess(
  emptyToNull,
  z.string().nullable().refine((value) => value === null || Number.isFinite(Date.parse(value)), 'Enter a valid publish date.'),
);
const contentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  shortDescription: z.string().trim().min(2).max(320),
  fullDescription: z.string().trim().min(2).max(10000),
  category: z.string().trim().min(2).max(120),
  eventDate: dateSchema.optional().default(null),
  eventLocation: z.string().trim().max(160).optional().default(''),
  displayPosition: z.coerce.number().int().min(0).max(100000).default(0),
  status: z.enum(['draft', 'published', 'archived']).default('draft'),
  isFeatured: z.enum(['true', 'false']).optional().default('false').transform((value) => value === 'true'),
  publishedAt: publishedAtSchema.optional().default(null),
  removeImage: z.enum(['true', 'false']).optional().default('false'),
  idempotencyKey: z.string().uuid().optional(),
}).strict();
const statusSchema = z.object({ status: z.enum(['draft', 'published', 'archived']) }).strict();
const featuredSchema = z.object({ isFeatured: z.boolean() }).strict();
function canPublishHomepageContent(req) {
  const permissions = req.user?.permissions ?? req.permissions ?? req.admin?.permissions ?? [];
  return hasPermission(permissions, 'posts.publish');
}

const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  q: z.string().trim().max(120).default(''),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  category: z.string().trim().min(2).max(120).optional(),
}).strict();

async function categoryIsActive(database, category) {
  const result = await database.query(
    `SELECT id FROM content_categories
     WHERE is_active = TRUE AND LOWER(BTRIM(name)) = LOWER(BTRIM($1))
     LIMIT 1`,
    [category],
  );
  return Boolean(result.rows[0]);
}

function parseImage(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Images must be 5 MB or smaller.' });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: 'Upload one image using the image field.' });
    }
    return next(error);
  });
}

function invalidRequest(res, error) {
  return res.status(400).json({
    error: 'Check the content fields and try again.',
    details: error.issues?.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function imageFailure(req) {
  return req.file ? validateHomepageContentImage(req.file) : { valid: true, value: null };
}

async function writeAudit(transaction, req, action, id, details) {
  await transaction.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
     VALUES ($1, $2, 'homepage_content', $3, $4::jsonb, $5)`,
    [req.admin.id, action, String(id), JSON.stringify(details), req.ip],
  );
}

function sendImage(res, row, { publicImage = false } = {}) {
  if (!row?.image_data) return res.status(404).json({ error: 'Image not found.' });
  res.set({
    'Cache-Control': publicImage ? 'no-store' : 'private, no-store',
    'Content-Type': row.image_mime,
    'Content-Length': String(row.image_data.length),
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
  });
  return res.send(row.image_data);
}

function publicImageCondition() {
  return `SELECT image_data, image_mime FROM homepage_content
    WHERE id = $1 AND ${publishedCondition}`;
}

export function createPostgresHomepageContentRouters({ database }) {
  const publicRouter = express.Router();
  const adminRouter = express.Router();

  publicRouter.get('/homepage-content', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const { page, limit, category } = parsed.data;
    const categoryClause = category ? ' AND category = $3' : '';
    const countCategoryClause = category ? ' AND category = $1' : '';
    const [items, count] = await Promise.all([
      database.query(
        `SELECT ${contentListColumns} FROM homepage_content
         WHERE ${publishedCondition}${categoryClause}
         ORDER BY display_position ASC, published_at DESC, id DESC
         LIMIT $1 OFFSET $2`,
        category ? [limit, (page - 1) * limit, category] : [limit, (page - 1) * limit],
      ),
      database.query(
        `SELECT COUNT(*)::int AS total FROM homepage_content WHERE ${publishedCondition}${countCategoryClause}`,
        category ? [category] : [],
      ),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    res.set('Cache-Control', 'no-store');
    return res.json({
      data: items.rows.map((row) => toHomepageContentRecord(row, { includeFullDescription: false })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }));

  publicRouter.get('/homepage-content/:id/image', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ error: 'Image not found.' });
    const result = await database.query(publicImageCondition(), [id.data]);
    return sendImage(res, result.rows[0], { publicImage: true });
  }));

  publicRouter.get('/homepage-content/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ error: 'Content not found.' });
    const result = await database.query(
      `SELECT ${contentDetailColumns} FROM homepage_content WHERE id = $1 AND ${publishedCondition}`,
      [id.data],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Content not found.' });
    res.set('Cache-Control', 'no-store');
    return res.json({ data: toHomepageContentRecord(result.rows[0]) });
  }));

  adminRouter.get('/homepage-content', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const { page, limit, q, status, category } = parsed.data;
    const values = [];
    const clauses = [];
    if (status) {
      values.push(status);
      clauses.push(`status = $${values.length}`);
    }
    if (category) {
      values.push(category);
      clauses.push(`category = $${values.length}`);
    }
    if (q) {
      values.push(`%${q}%`);
      clauses.push(`(title ILIKE $${values.length} OR short_description ILIKE $${values.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const listValues = [...values, limit, (page - 1) * limit];
    const [items, count] = await Promise.all([
      database.query(
        `SELECT ${contentListColumns} FROM homepage_content ${where}
         ORDER BY updated_at DESC, id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        listValues,
      ),
      database.query(`SELECT COUNT(*)::int AS total FROM homepage_content ${where}`, values),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    return res.json({
      data: items.rows.map((row) => toHomepageContentRecord(row, { admin: true, includeFullDescription: false })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }));

  adminRouter.get('/homepage-content/:id/image', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ error: 'Image not found.' });
    const result = await database.query(
      'SELECT image_data, image_mime FROM homepage_content WHERE id = $1',
      [id.data],
    );
    return sendImage(res, result.rows[0]);
  }));

  adminRouter.get('/homepage-content/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ error: 'Content not found.' });
    const result = await database.query(
      `SELECT ${contentDetailColumns} FROM homepage_content WHERE id = $1`,
      [id.data],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Content not found.' });
    return res.json({ data: toHomepageContentRecord(result.rows[0], { admin: true }) });
  }));

  adminRouter.post('/homepage-content', parseImage, asyncHandler(async (req, res) => {
    const parsed = contentSchema.safeParse(req.body || {});
    if (!parsed.success) return invalidRequest(res, parsed.error);
    if (parsed.data.status === 'published' && !canPublishHomepageContent(req)) {
      return res.status(403).json({ error: 'Publishing homepage content requires publication permission.' });
    }
    if (!await categoryIsActive(database, parsed.data.category)) {
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    const image = imageFailure(req);
    if (!image.valid) return res.status(400).json({ error: image.error });
    if (parsed.data.status === 'published' && !image.value) {
      return res.status(400).json({ error: 'Upload an image before publishing content.' });
    }
    const record = parsed.data;
    const imageValue = image.value;
    const result = await database.inTransaction(async (transaction) => {
      const inserted = await transaction.query(
        `INSERT INTO homepage_content (
           title, short_description, full_description, image_data, image_mime, image_original_name,
           image_size, image_sha256, category, event_date, event_location, display_position, status,
           is_featured, published_at, idempotency_key, created_by, updated_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULLIF($11, ''), $12, $13::varchar,
           $14, CASE WHEN $13::varchar = 'published' THEN COALESCE($15::timestamptz, NOW()) ELSE $15::timestamptz END,
           $16, $17, $17
         )
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING ${contentColumns}`,
        [
          record.title, record.shortDescription, record.fullDescription,
          imageValue?.data || null, imageValue?.mime || null, imageValue?.originalName || null,
          imageValue?.size || null, imageValue?.sha256 || null, record.category, record.eventDate,
          record.eventLocation, record.displayPosition, record.status, record.isFeatured, record.publishedAt,
          record.idempotencyKey || null, req.admin.id,
        ],
      );
      if (inserted.rows[0]) {
        let created = inserted.rows[0];
        if (created.has_image) {
          const withImageUrl = await transaction.query(
            `UPDATE homepage_content
             SET image_url = '/api/homepage-content/' || id::text || '/image'
             WHERE id = $1 RETURNING ${contentColumns}`,
            [created.id],
          );
          created = withImageUrl.rows[0];
        }
        await writeAudit(transaction, req, 'homepage_content.created', created.id, { status: record.status });
        return created;
      }
      if (!record.idempotencyKey) throw new Error('Homepage content insert unexpectedly returned no record.');
      const existing = await transaction.query(
        `SELECT ${contentColumns} FROM homepage_content WHERE idempotency_key = $1`,
        [record.idempotencyKey],
      );
      return existing.rows[0];
    });
    if (!result) throw new Error('Homepage content could not be loaded after submission.');
    return res.status(201).json({ data: toHomepageContentRecord(result, { admin: true }) });
  }));

  adminRouter.put('/homepage-content/:id', parseImage, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = contentSchema.safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Content ID is invalid.' });
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const image = imageFailure(req);
    if (!image.valid) return res.status(400).json({ error: image.error });
    const record = parsed.data;
    if (record.status === 'published' && !image.value && record.removeImage === 'true') {
      return res.status(400).json({ error: 'Upload an image before publishing content.' });
    }

    const result = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        `SELECT id, status, category, image_data IS NOT NULL AS has_image
         FROM homepage_content WHERE id = $1 FOR UPDATE`,
        [id.data],
      );
      const current = selected.rows[0];
      if (!current) return null;
      if (current.status !== record.status && !canPublishHomepageContent(req)) {
        return { forbiddenStatusChange: true };
      }
      const categoryUnchanged = current.category.trim().toLowerCase() === record.category.trim().toLowerCase();
      if (!categoryUnchanged && !await categoryIsActive(transaction, record.category)) {
        return { invalidCategory: true };
      }
      const hasImage = image.value ? true : record.removeImage === 'true' ? false : Boolean(current.has_image);
      if (record.status === 'published' && !hasImage) return { missingImage: true };
      const result = await transaction.query(
        `UPDATE homepage_content SET
           title = $1, short_description = $2, full_description = $3,
           image_data = CASE WHEN $18 THEN $4::bytea WHEN $19 THEN NULL ELSE image_data END,
           image_mime = CASE WHEN $18 THEN $5 WHEN $19 THEN NULL ELSE image_mime END,
           image_original_name = CASE WHEN $18 THEN $6 WHEN $19 THEN NULL ELSE image_original_name END,
           image_size = CASE WHEN $18 THEN $7 WHEN $19 THEN NULL ELSE image_size END,
           image_sha256 = CASE WHEN $18 THEN $8 WHEN $19 THEN NULL ELSE image_sha256 END,
           image_url = CASE WHEN $18 THEN '/api/homepage-content/' || id::text || '/image'
             WHEN $19 THEN NULL ELSE image_url END,
           category = $9, event_date = $10, event_location = NULLIF($11, ''),
           display_position = $12, status = $13::varchar, is_featured = $14,
           published_at = CASE WHEN $13::varchar = 'published'
             THEN COALESCE($15::timestamptz, published_at, NOW()) ELSE $15::timestamptz END,
           updated_by = $16
         WHERE id = $17
         RETURNING ${contentColumns}`,
        [
          record.title, record.shortDescription, record.fullDescription,
          image.value?.data || null, image.value?.mime || null, image.value?.originalName || null,
          image.value?.size || null, image.value?.sha256 || null, record.category, record.eventDate,
          record.eventLocation, record.displayPosition, record.status, record.isFeatured, record.publishedAt,
          req.admin.id, id.data, Boolean(image.value), record.removeImage === 'true',
        ],
      );
      await writeAudit(transaction, req, 'homepage_content.updated', id.data, {
        previousStatus: current.status,
        status: record.status,
        isFeatured: record.isFeatured,
        imageReplaced: Boolean(image.value),
        imageRemoved: record.removeImage === 'true',
      });
      return result.rows[0];
    });
    if (!result) return res.status(404).json({ error: 'Content not found.' });
    if (result.forbiddenStatusChange) {
      return res.status(403).json({ error: 'Changing homepage content publication status requires publication permission.' });
    }
    if (result.invalidCategory) return res.status(400).json({ error: 'Choose an active content category.' });
    if (result.missingImage) return res.status(400).json({ error: 'Upload an image before publishing content.' });
    return res.json({ data: toHomepageContentRecord(result, { admin: true }) });
  }));

  adminRouter.patch('/homepage-content/:id/status', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = statusSchema.safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Content ID is invalid.' });
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const result = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        `SELECT id, status, image_data IS NOT NULL AS has_image
         FROM homepage_content WHERE id = $1 FOR UPDATE`,
        [id.data],
      );
      const current = selected.rows[0];
      if (!current) return null;
      if (parsed.data.status === 'published' && !current.has_image) return { missingImage: true };
      const changed = await transaction.query(
        `UPDATE homepage_content
         SET status = $1::varchar,
             published_at = CASE WHEN $1::varchar = 'published' THEN NOW() ELSE published_at END,
             updated_by = $2
         WHERE id = $3
         RETURNING ${contentColumns}`,
        [parsed.data.status, req.admin.id, id.data],
      );
      await writeAudit(transaction, req, 'homepage_content.status_changed', id.data, {
        from: current.status,
        to: parsed.data.status,
      });
      return changed.rows[0];
    });
    if (!result) return res.status(404).json({ error: 'Content not found.' });
    if (result.missingImage) return res.status(400).json({ error: 'Upload an image before publishing content.' });
    return res.json({ data: toHomepageContentRecord(result, { admin: true }) });
  }));

  adminRouter.patch('/homepage-content/:id/featured', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = featuredSchema.safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Content ID is invalid.' });
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const result = await database.inTransaction(async (transaction) => {
      const updated = await transaction.query(
        `UPDATE homepage_content
         SET is_featured = $1, updated_by = $2
         WHERE id = $3
         RETURNING ${contentColumns}`,
        [parsed.data.isFeatured, req.admin.id, id.data],
      );
      if (!updated.rows[0]) return null;
      await writeAudit(transaction, req, 'homepage_content.featured_changed', id.data, {
        isFeatured: parsed.data.isFeatured,
      });
      return updated.rows[0];
    });
    if (!result) return res.status(404).json({ error: 'Content not found.' });
    return res.json({ data: toHomepageContentRecord(result, { admin: true }) });
  }));

  adminRouter.delete('/homepage-content/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Content ID is invalid.' });
    const deleted = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'DELETE FROM homepage_content WHERE id = $1 RETURNING id, title, status',
        [id.data],
      );
      if (result.rows[0]) {
        await writeAudit(transaction, req, 'homepage_content.deleted', id.data, {
          title: result.rows[0].title,
          status: result.rows[0].status,
        });
      }
      return result.rows[0];
    });
    if (!deleted) return res.status(404).json({ error: 'Content not found.' });
    return res.status(204).end();
  }));

  return { publicRouter, adminRouter };
}
