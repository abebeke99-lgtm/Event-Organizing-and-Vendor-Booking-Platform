import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validateProfilePhoto, MAX_PROFILE_PHOTO_BYTES } from '../lib/profilePhoto.js';
import { getRequestId } from '../lib/requestContext.js';
import { auditSeverityForAction, sanitizeAuditDetails } from '../lib/security.js';
import { hasPermission } from '../lib/rbac.js';

export const POST_UPLOADS_DIRECTORY = fileURLToPath(new URL('../../uploads/posts/', import.meta.url));
const uploadExtensions = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
const idSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const postSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(20000),
  summary: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().max(200).optional()),
  category: z.string().trim().min(2).max(120),
  status: z.enum(['draft', 'published']).default('draft'),
  is_featured: z.union([
    z.boolean(),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  ]).default(false),
}).strict();
const providerPostSchema = postSchema.omit({ is_featured: true, status: true });
const listSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  category: z.string().trim().min(2).max(120).optional(),
  search: z.string().trim().max(120).default(''),
}).strict();
const publicListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(30).default(9),
  sort: z.enum(['featured', 'latest', 'recommended']).default('featured'),
  featured: z.enum(['true', 'false']).optional(),
  category: z.string().trim().min(2).max(120).optional(),
}).strict();

await mkdir(POST_UPLOADS_DIRECTORY, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, POST_UPLOADS_DIRECTORY),
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${uploadExtensions.get(file.mimetype) || '.bin'}`),
  }),
  limits: { fileSize: MAX_PROFILE_PHOTO_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const expected = uploadExtensions.get(file.mimetype);
    if (!expected || extension !== expected) {
      return callback(Object.assign(new Error('Choose a matching JPG, PNG, or WebP image.'), { status: 400 }));
    }
    return callback(null, true);
  },
});

function parseUpload(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Images must be 5 MB or smaller.' });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: 'Upload one image using the image field.' });
    }
    return res.status(error.status || 400).json({ error: error.message || 'The image upload is invalid.' });
  });
}

async function removeUpload(filePath) {
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function validateUpload(file) {
  if (!file) return null;
  const buffer = await readFile(file.path);
  const validation = validateProfilePhoto(file.mimetype, buffer);
  if (!validation.valid) {
    await removeUpload(file.path);
    return validation.error;
  }
  return null;
}

function uploadUrl(file) {
  return file ? `/uploads/posts/${path.basename(file.filename)}` : null;
}

async function removeOldPostImage(imageUrl) {
  if (!imageUrl || !imageUrl.startsWith('/uploads/posts/')) return;
  const filename = path.basename(imageUrl);
  if (filename !== imageUrl.slice('/uploads/posts/'.length)) return;
  await removeUpload(path.join(POST_UPLOADS_DIRECTORY, filename));
}

function normalizePost(row) {
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    summary: row.summary,
    category: row.category,
    imageUrl: row.image_url,
    status: row.status,
    isFeatured: Boolean(row.is_featured),
    authorId: row.author_id == null ? null : Number(row.author_id),
    authorName: row.author_name || null,
    businessName: row.business_name || null,
    publishedAt: row.published_at,
    viewCount: row.view_count == null ? null : Number(row.view_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function validationError(res, error) {
  return res.status(400).json({
    error: 'Check the post fields and try again.',
    details: error.issues?.map(({ path: field, message }) => ({ field: field.join('.'), message })),
  });
}

async function writePostAudit(transaction, req, action, postId, details) {
  const actorId = req.admin?.id ?? req.platformUser?.id;
  if (actorId == null) throw new Error('An authenticated post author is required for audit logging.');
  await transaction.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
     VALUES ($1, $2, 'post', $3, $4::jsonb, $5, $6, 'success', $7)`,
    [
      actorId,
      action,
      String(postId),
      JSON.stringify(sanitizeAuditDetails(details)),
      req.ip || null,
      getRequestId(),
      auditSeverityForAction(action),
    ],
  );
}

function requireProviderPostPermission(req, res, next) {
  if (hasPermission(req.platformUser?.permissions || [], 'posts.manage_own')) return next();
  return res.status(403).json({ error: 'Access denied.' });
}

async function categoryIsActive(database, category) {
  const result = await database.query(
    `SELECT id FROM content_categories
     WHERE is_active = TRUE AND LOWER(BTRIM(name)) = LOWER(BTRIM($1))
     LIMIT 1`,
    [category],
  );
  return Boolean(result.rows[0]);
}

function applyPublicFilters(query, values, category, featured) {
  const clauses = ["post.status = 'published'", 'post.published_at IS NOT NULL', 'post.published_at <= NOW()'];
  if (category) {
    values.push(category);
    clauses.push(`post.category = $${values.length}`);
  }
  if (featured === 'true') clauses.push('post.is_featured = TRUE');
  if (featured === 'false') clauses.push('post.is_featured = FALSE');
  return `${query} WHERE ${clauses.join(' AND ')}`;
}

const publicPostSelect = `SELECT post.*, post_author.full_name AS author_name,
    provider_profile.business_name AS business_name
  FROM posts post
  LEFT JOIN users post_author ON post_author.id = post.author_id
  LEFT JOIN vendor_profiles provider_profile ON provider_profile.user_id = post.author_id`;

export function createPostRouters({ database }) {
  const publicRouter = express.Router();
  const customerRouter = express.Router();
  const adminRouter = express.Router();
  const providerRouter = express.Router();
  let viewCountAvailable;

  async function supportsViewCounts() {
    if (viewCountAvailable !== undefined) return viewCountAvailable;
    const result = await database.query(
      `SELECT EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = current_schema()
           AND table_name = 'posts'
           AND column_name = 'view_count'
       ) AS available`,
    );
    viewCountAvailable = result.rows[0]?.available === true;
    return viewCountAvailable;
  }

  const listPublished = async (req, res) => {
    const parsed = publicListSchema.safeParse(req.query);
    if (!parsed.success) return validationError(res, parsed.error);
    const { page, limit, category, featured, sort } = parsed.data;
    const values = [];
    const where = applyPublicFilters(publicPostSelect, values, category, featured);
    const useViewCounts = sort === 'recommended' && await supportsViewCounts();
    const orderBy = useViewCounts
      ? 'post.view_count DESC, post.is_featured DESC, post.published_at DESC, post.id DESC'
      : sort === 'latest'
        ? 'post.published_at DESC, post.id DESC'
        : 'post.is_featured DESC, post.published_at DESC, post.id DESC';
    const [items, count] = await Promise.all([
      database.query(
        `${where} ORDER BY ${orderBy}
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, (page - 1) * limit],
      ),
      database.query(`SELECT COUNT(*)::int AS total FROM (${where}) published_posts`, values),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    res.set('Cache-Control', 'no-store');
    return res.json({
      data: items.rows.map(normalizePost),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  };

  const getPublished = async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(404).json({ error: 'Post not found.' });
    const canTrackViews = await supportsViewCounts();
    const result = canTrackViews
      ? await database.query(
        `WITH visible_post AS (
           UPDATE posts SET view_count = view_count + 1
           WHERE id = $1 AND status = 'published' AND published_at IS NOT NULL AND published_at <= NOW()
           RETURNING *
         )
         SELECT visible_post.*, post_author.full_name AS author_name,
                provider_profile.business_name AS business_name
         FROM visible_post
         LEFT JOIN users post_author ON post_author.id = visible_post.author_id
         LEFT JOIN vendor_profiles provider_profile ON provider_profile.user_id = visible_post.author_id`,
        [id.data],
      )
      : await database.query(
        `${publicPostSelect}
         WHERE post.id = $1 AND post.status = 'published'
           AND post.published_at IS NOT NULL AND post.published_at <= NOW()`,
        [id.data],
      );
    if (!result.rows[0]) return res.status(404).json({ error: 'Post not found.' });
    res.set('Cache-Control', 'no-store');
    return res.json({ data: normalizePost(result.rows[0]) });
  };

  publicRouter.get('/posts', asyncHandler(listPublished));
  publicRouter.get('/posts/:id', asyncHandler(getPublished));
  publicRouter.get('/content-categories', asyncHandler(async (_req, res) => {
    const result = await database.query(
      'SELECT id, name FROM content_categories WHERE is_active = TRUE ORDER BY LOWER(name), id',
    );
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
  }));
  publicRouter.use((_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.get('/', asyncHandler(listPublished));
  customerRouter.get('/:id', asyncHandler(getPublished));
  customerRouter.use((_req, res) => res.status(403).json({ error: 'Access denied.' }));
  providerRouter.use(requireProviderPostPermission);

  adminRouter.get('/posts', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return validationError(res, parsed.error);
    const { page, limit, status, category, search } = parsed.data;
    const schemaSupportsPostEnhancements = await supportsViewCounts();
    const values = [];
    const clauses = [];
    for (const [column, value] of [['status', status], ['category', category]]) {
      if (!value) continue;
      values.push(value);
      clauses.push(`${column} = $${values.length}`);
    }
    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(title ILIKE $${values.length} OR description ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const [items, count] = await Promise.all([
      database.query(
        `SELECT posts.*, author.full_name AS author_name
         FROM posts LEFT JOIN users author ON author.id = posts.author_id ${where}
         ORDER BY posts.updated_at DESC, posts.id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, (page - 1) * limit],
      ),
      database.query(`SELECT COUNT(*)::int AS total FROM posts ${where}`, values),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    return res.json({
      data: items.rows.map(normalizePost),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      capabilities: {
        archiving: schemaSupportsPostEnhancements,
        viewCounts: schemaSupportsPostEnhancements,
      },
    });
  }));

  adminRouter.get('/posts/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const result = await database.query(
      `SELECT posts.*, author.full_name AS author_name
       FROM posts LEFT JOIN users author ON author.id = posts.author_id
       WHERE posts.id = $1`,
      [id.data],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(result.rows[0]) });
  }));

  function requirePublishPermission(req, res, next) {
    if (req.body?.status !== 'published'
      || canPublishPosts(req)) {
      return next();
    }
    return removeUpload(req.file?.path)
      .then(() => res.status(403).json({ message: 'Access denied.', requiredPermission: 'posts.publish' }), next);
  }

  function canPublishPosts(req) {
    return Boolean(req.admin?.is_super_admin)
      || hasPermission(req.admin?.permissions || [], 'posts.publish');
  }

  function requirePublishActionPermission(req, res, next) {
    if (canPublishPosts(req)) return next();
    return res.status(403).json({ message: 'Access denied.', requiredPermission: 'posts.publish' });
  }

  adminRouter.post('/posts', parseUpload, requirePublishPermission, asyncHandler(async (req, res) => {
    const parsed = postSchema.safeParse(req.body || {});
    if (!parsed.success) {
      await removeUpload(req.file?.path);
      return validationError(res, parsed.error);
    }
    if (!await categoryIsActive(database, parsed.data.category)) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    const invalidImage = await validateUpload(req.file);
    if (invalidImage) return res.status(400).json({ error: invalidImage });
    const record = parsed.data;
    try {
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO posts (title, description, summary, category, image_url, status, is_featured, author_id, published_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
             CASE WHEN $6::varchar = 'published' THEN NOW() ELSE NULL END)
           RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category,
            uploadUrl(req.file), record.status, record.is_featured, req.admin.id,
          ],
        );
        await writePostAudit(transaction, req, 'post.created', inserted.rows[0].id, {
          status: inserted.rows[0].status,
          category: inserted.rows[0].category,
          isFeatured: inserted.rows[0].is_featured,
          hasImage: Boolean(inserted.rows[0].image_url),
        });
        return inserted;
      });
      return res.status(201).json({ data: normalizePost(result.rows[0]) });
    } catch (error) {
      await removeUpload(req.file?.path);
      throw error;
    }
  }));

  adminRouter.put('/posts/:id', parseUpload, requirePublishPermission, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = postSchema.safeParse(req.body || {});
    if (!id.success) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Post ID is invalid.' });
    }
    if (!parsed.success) {
      await removeUpload(req.file?.path);
      return validationError(res, parsed.error);
    }
    const invalidImage = await validateUpload(req.file);
    if (invalidImage) return res.status(400).json({ error: invalidImage });
    const record = parsed.data;
    let updated;
    try {
      updated = await database.inTransaction(async (transaction) => {
        const previous = await transaction.query(
          'SELECT status, category, is_featured, image_url FROM posts WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        if (!previous.rows[0]) return null;
        const categoryUnchanged = previous.rows[0].category.trim().toLowerCase() === record.category.trim().toLowerCase();
        if (!categoryUnchanged && !await categoryIsActive(transaction, record.category)) {
          return { invalidCategory: true };
        }
        const result = await transaction.query(
          `UPDATE posts SET title = $1, description = $2, summary = $3, category = $4,
             image_url = COALESCE($5, image_url), status = $6, is_featured = $7,
             published_at = CASE WHEN $6::varchar = 'published' THEN COALESCE(published_at, NOW()) ELSE NULL END,
             author_id = COALESCE(author_id, $8)
           WHERE id = $9 RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category,
            uploadUrl(req.file), record.status, record.is_featured, req.admin.id, id.data,
          ],
        );
        await writePostAudit(transaction, req, 'post.updated', id.data, {
          fromStatus: previous.rows[0].status,
          toStatus: result.rows[0].status,
          category: result.rows[0].category,
          isFeatured: result.rows[0].is_featured,
          imageUpdated: Boolean(req.file),
        });
        return { post: result.rows[0], previousImage: previous.rows[0].image_url };
      });
    } catch (error) {
      await removeUpload(req.file?.path);
      throw error;
    }
    if (!updated) {
      await removeUpload(req.file?.path);
      return res.status(404).json({ error: 'Post not found.' });
    }
    if (updated.invalidCategory) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    if (req.file && updated.previousImage !== updated.post.image_url) {
      await removeOldPostImage(updated.previousImage);
    }
    return res.json({ data: normalizePost(updated.post) });
  }));

  adminRouter.patch('/posts/:id/publish', requirePublishActionPermission, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        'SELECT status FROM posts WHERE id = $1 FOR UPDATE',
        [id.data],
      );
      if (!selected.rows[0]) return null;
      const nextStatus = selected.rows[0].status === 'published' ? 'draft' : 'published';
      const result = await transaction.query(
        `UPDATE posts SET status = $1, published_at = CASE WHEN $1::varchar = 'published' THEN NOW() ELSE NULL END
         WHERE id = $2 RETURNING *`,
        [nextStatus, id.data],
      );
      await writePostAudit(
        transaction,
        req,
        nextStatus === 'published' ? 'post.published' : 'post.unpublished',
        id.data,
        { fromStatus: selected.rows[0].status, toStatus: nextStatus },
      );
      return result.rows[0];
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(updated) });
  }));

  adminRouter.patch('/posts/:id/archive', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!await supportsViewCounts()) {
      return res.status(409).json({ error: 'Post archiving is unavailable until the ordered Posts database migration is applied.' });
    }
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        'SELECT status, published_at FROM posts WHERE id = $1 FOR UPDATE',
        [id.data],
      );
      if (!selected.rows[0]) return null;
      const previous = selected.rows[0];
      const nextStatus = previous.status === 'archived'
        ? (previous.published_at ? 'published' : 'draft')
        : 'archived';
      const result = await transaction.query(
        `UPDATE posts SET status = $1,
           published_at = CASE WHEN $1::varchar = 'draft' THEN NULL ELSE published_at END
         WHERE id = $2 RETURNING *`,
        [nextStatus, id.data],
      );
      await writePostAudit(
        transaction,
        req,
        nextStatus === 'archived' ? 'post.archived' : 'post.unarchived',
        id.data,
        { fromStatus: previous.status, toStatus: nextStatus },
      );
      return result.rows[0];
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(updated) });
  }));

  adminRouter.patch('/posts/:id/feature', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const updated = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE posts SET is_featured = NOT is_featured WHERE id = $1 RETURNING *`,
        [id.data],
      );
      if (!result.rows[0]) return null;
      await writePostAudit(
        transaction,
        req,
        result.rows[0].is_featured ? 'post.featured' : 'post.unfeatured',
        id.data,
        { isFeatured: result.rows[0].is_featured },
      );
      return result.rows[0];
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(updated) });
  }));

  adminRouter.delete('/posts/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const deleted = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'DELETE FROM posts WHERE id = $1 RETURNING id, image_url, status, category',
        [id.data],
      );
      if (!result.rows[0]) return null;
      await writePostAudit(transaction, req, 'post.deleted', result.rows[0].id, {
        status: result.rows[0].status,
        category: result.rows[0].category,
        hadImage: Boolean(result.rows[0].image_url),
      });
      return result.rows[0];
    });
    if (!deleted) return res.status(404).json({ error: 'Post not found.' });
    await removeOldPostImage(deleted.image_url);
    return res.status(204).end();
  }));

  providerRouter.get('/posts', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return validationError(res, parsed.error);
    const { page, limit, status, category, search } = parsed.data;
    const providerId = req.platformUser.id;
    const schemaSupportsPostEnhancements = await supportsViewCounts();
    const values = [providerId];
    const clauses = ['author_id = $1'];
    for (const [column, value] of [['status', status], ['category', category]]) {
      if (!value) continue;
      values.push(value);
      clauses.push(`${column} = $${values.length}`);
    }
    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(title ILIKE $${values.length} OR description ILIKE $${values.length} OR summary ILIKE $${values.length})`);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const [items, count] = await Promise.all([
      database.query(
        `SELECT * FROM posts ${where}
         ORDER BY updated_at DESC, id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, (page - 1) * limit],
      ),
      database.query(`SELECT COUNT(*)::int AS total FROM posts ${where}`, values),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    return res.json({
      data: items.rows.map(normalizePost),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      capabilities: {
        archiving: schemaSupportsPostEnhancements,
        viewCounts: schemaSupportsPostEnhancements,
      },
    });
  }));

  providerRouter.get('/posts/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const result = await database.query(
      'SELECT * FROM posts WHERE id = $1 AND author_id = $2',
      [id.data, req.platformUser.id],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(result.rows[0]) });
  }));

  providerRouter.post('/posts', parseUpload, asyncHandler(async (req, res) => {
    const parsed = providerPostSchema.safeParse(req.body || {});
    if (!parsed.success) {
      await removeUpload(req.file?.path);
      return validationError(res, parsed.error);
    }
    if (!await categoryIsActive(database, parsed.data.category)) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    const invalidImage = await validateUpload(req.file);
    if (invalidImage) return res.status(400).json({ error: invalidImage });
    const record = parsed.data;
    try {
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO posts (title, description, summary, category, image_url, status, is_featured, author_id, published_at)
           VALUES ($1, $2, $3, $4, $5, 'draft', FALSE, $6, NULL)
           RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category,
            uploadUrl(req.file), req.platformUser.id,
          ],
        );
        await writePostAudit(transaction, req, 'post.created', inserted.rows[0].id, {
          status: inserted.rows[0].status,
          category: inserted.rows[0].category,
          isFeatured: false,
          hasImage: Boolean(inserted.rows[0].image_url),
        });
        return inserted;
      });
      return res.status(201).json({ data: normalizePost(result.rows[0]) });
    } catch (error) {
      await removeUpload(req.file?.path);
      throw error;
    }
  }));

  providerRouter.put('/posts/:id', parseUpload, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = providerPostSchema.safeParse(req.body || {});
    if (!id.success) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Post ID is invalid.' });
    }
    if (!parsed.success) {
      await removeUpload(req.file?.path);
      return validationError(res, parsed.error);
    }
    const invalidImage = await validateUpload(req.file);
    if (invalidImage) return res.status(400).json({ error: invalidImage });
    const record = parsed.data;
    let updated;
    try {
      updated = await database.inTransaction(async (transaction) => {
        const previous = await transaction.query(
          `SELECT status, category, is_featured, image_url FROM posts
           WHERE id = $1 AND author_id = $2 FOR UPDATE`,
          [id.data, req.platformUser.id],
        );
        if (!previous.rows[0]) return null;
        const categoryUnchanged = previous.rows[0].category.trim().toLowerCase() === record.category.trim().toLowerCase();
        if (!categoryUnchanged && !await categoryIsActive(transaction, record.category)) {
          return { invalidCategory: true };
        }
        const result = await transaction.query(
          `UPDATE posts SET title = $1, description = $2, summary = $3, category = $4,
             image_url = COALESCE($5, image_url)
           WHERE id = $6 AND author_id = $7 RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category,
            uploadUrl(req.file), id.data, req.platformUser.id,
          ],
        );
        await writePostAudit(transaction, req, 'post.updated', id.data, {
          fromStatus: previous.rows[0].status,
          toStatus: result.rows[0].status,
          category: result.rows[0].category,
          isFeatured: result.rows[0].is_featured,
          imageUpdated: Boolean(req.file),
        });
        return { post: result.rows[0], previousImage: previous.rows[0].image_url };
      });
    } catch (error) {
      await removeUpload(req.file?.path);
      throw error;
    }
    if (!updated) {
      await removeUpload(req.file?.path);
      return res.status(404).json({ error: 'Post not found.' });
    }
    if (updated.invalidCategory) {
      await removeUpload(req.file?.path);
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    if (req.file && updated.previousImage !== updated.post.image_url) {
      await removeOldPostImage(updated.previousImage);
    }
    return res.json({ data: normalizePost(updated.post) });
  }));

  providerRouter.patch('/posts/:id/publish', (_req, res) => (
    res.status(403).json({ error: 'Only Administrators can publish posts.' })
  ));

  providerRouter.patch('/posts/:id/archive', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!await supportsViewCounts()) {
      return res.status(409).json({ error: 'Post archiving is unavailable until the ordered Posts database migration is applied.' });
    }
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        'SELECT status, published_at FROM posts WHERE id = $1 AND author_id = $2 FOR UPDATE',
        [id.data, req.platformUser.id],
      );
      if (!selected.rows[0]) return null;
      const previous = selected.rows[0];
      const nextStatus = previous.status === 'archived'
        ? (previous.published_at ? 'published' : 'draft')
        : 'archived';
      const result = await transaction.query(
        `UPDATE posts SET status = $1,
           published_at = CASE WHEN $1::varchar = 'draft' THEN NULL ELSE published_at END
         WHERE id = $2 AND author_id = $3 RETURNING *`,
        [nextStatus, id.data, req.platformUser.id],
      );
      await writePostAudit(
        transaction,
        req,
        nextStatus === 'archived' ? 'post.archived' : 'post.unarchived',
        id.data,
        { fromStatus: previous.status, toStatus: nextStatus },
      );
      return result.rows[0];
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(updated) });
  }));

  providerRouter.delete('/posts/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const deleted = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'DELETE FROM posts WHERE id = $1 AND author_id = $2 RETURNING id, image_url, status, category',
        [id.data, req.platformUser.id],
      );
      if (!result.rows[0]) return null;
      await writePostAudit(transaction, req, 'post.deleted', result.rows[0].id, {
        status: result.rows[0].status,
        category: result.rows[0].category,
        hadImage: Boolean(result.rows[0].image_url),
      });
      return result.rows[0];
    });
    if (!deleted) return res.status(404).json({ error: 'Post not found.' });
    await removeOldPostImage(deleted.image_url);
    return res.status(204).end();
  }));
  providerRouter.use((_req, res) => res.status(403).json({ error: 'Access denied.' }));

  return { publicRouter, customerRouter, adminRouter, providerRouter };
}
