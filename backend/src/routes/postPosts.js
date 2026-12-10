import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { validateProfilePhoto, MAX_PROFILE_PHOTO_BYTES } from '../lib/profilePhoto.js';
import { createR2ObjectKey } from '../lib/r2Storage.js';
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
  category: z.string().trim().min(2).max(80),
  status: z.enum(['draft', 'published']).default('draft'),
  is_featured: z.union([
    z.boolean(),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  ]).default(false),
}).strict();
const providerPostSchema = postSchema.omit({ is_featured: true, status: true });
const providerPostContentSchema = providerPostSchema.extend({
  postType: z.enum(['product', 'service', 'business']).default('business'),
  price: z.preprocess((value) => value === '' || value == null ? undefined : value,
    z.coerce.number().finite().min(0).max(9999999999.99).optional()),
  currency: z.literal('ETB').default('ETB'),
  availability: z.string().trim().max(200).default(''),
  businessContact: z.string().trim().max(500).default(''),
  location: z.string().trim().max(200).default(''),
  visibility: z.enum(['public', 'unlisted']).default('public'),
});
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

const providerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROFILE_PHOTO_BYTES, files: 5 },
  fileFilter: (_req, file, callback) => {
    const extension = path.extname(file.originalname || '').toLowerCase();
    const expected = uploadExtensions.get(file.mimetype);
    if (!expected || extension !== expected) {
      return callback(Object.assign(new Error('Choose a matching JPG, PNG, or WebP image.'), { status: 400 }));
    }
    return callback(null, true);
  },
});

function parseProviderUpload(req, res, next) {
  providerUpload.fields([{ name: 'images', maxCount: 5 }, { name: 'image', maxCount: 1 }])(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Images must be 5 MB or smaller.' });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: 'Upload up to five images using the images field.' });
    }
    return res.status(error.status || 400).json({ error: error.message || 'The image upload is invalid.' });
  });
}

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

function postImageKeys(row) {
  if (Array.isArray(row.image_object_keys)) return row.image_object_keys;
  if (typeof row.image_object_keys === 'string') {
    try {
      const parsed = JSON.parse(row.image_object_keys);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizePost(row, mediaScope = 'public') {
  const imageKeys = postImageKeys(row);
  const mediaPath = mediaScope === 'provider'
    ? '/api/provider/posts'
    : mediaScope === 'customer'
      ? '/api/customer/posts'
      : mediaScope === 'admin'
        ? '/api/admin/posts'
        : '/api/public/posts';
  return {
    id: Number(row.id),
    title: row.title,
    description: row.description,
    summary: row.summary,
    category: row.category,
    imageUrl: imageKeys.length ? `${mediaPath}/${row.id}/media/0` : row.image_url,
    imageUrls: imageKeys.length
      ? imageKeys.map((_key, index) => `${mediaPath}/${row.id}/media/${index}`)
      : row.image_url ? [row.image_url] : [],
    postType: row.post_type || 'business',
    price: row.price == null ? null : Number(row.price),
    currency: row.currency || 'ETB',
    availability: row.availability || '',
    businessContact: row.business_contact || '',
    location: row.location || '',
    visibility: row.visibility || 'public',
    approvalStatus: row.approval_status || (row.status === 'published' ? 'approved' : 'draft'),
    rejectionReason: row.rejection_reason || '',
    promotionStatus: row.promotion_status || 'none',
    promotionRequestNote: row.promotion_request_note || '',
    promotionRequestedAt: row.promotion_requested_at || null,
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
  const clauses = [
    "post.status = 'published'",
    "post.approval_status = 'approved'",
    "post.visibility = 'public'",
    'post.published_at IS NOT NULL',
    'post.published_at <= NOW()',
  ];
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

export function createPostRouters({ database, storage = null }) {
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

  function providerFiles(req) {
    const files = req.files || {};
    return [...(files.images || []), ...(files.image || [])];
  }

  async function saveProviderImages(files, ownerId) {
    if (!files.length) return [];
    if (!storage) {
      throw Object.assign(new Error('Image uploads are unavailable because secure image storage is not configured.'), {
        status: 503,
      });
    }
    const savedKeys = [];
    try {
      for (const file of files) {
        const validation = validateProfilePhoto(file.mimetype, file.buffer);
        if (!validation.valid) {
          throw Object.assign(new Error(validation.error), { status: 400 });
        }
        const key = createR2ObjectKey('posts', ownerId, file.mimetype);
        await storage.putObject({ key, body: file.buffer, contentType: file.mimetype });
        savedKeys.push(key);
      }
      return savedKeys;
    } catch (error) {
      await Promise.all(savedKeys.map((key) => storage.deleteObject({ key })));
      throw error;
    }
  }

  async function deleteProviderImages(keys) {
    if (!keys.length) return;
    if (!storage) {
      throw Object.assign(new Error('Secure image storage is unavailable; stored post images cannot be removed.'), {
        status: 503,
      });
    }
    await Promise.all(keys.map((key) => storage.deleteObject({ key })));
  }

  async function sendPostMedia(req, res, scope) {
    const id = idSchema.safeParse(req.params.id);
    const index = z.coerce.number().int().min(0).max(4).safeParse(req.params.index);
    if (!id.success || !index.success) return res.status(404).json({ error: 'Post image not found.' });
    const ownerScope = scope === 'provider' || scope === 'customer';
    const ownerClause = ownerScope ? ' AND author_id = $2' : '';
    const values = ownerScope ? [id.data, req.platformUser.id] : [id.data];
    const visibilityClause = scope === 'public'
      ? " AND status = 'published' AND approval_status = 'approved' AND visibility = 'public' AND published_at <= NOW()"
      : '';
    const result = await database.query(
      `SELECT image_object_keys FROM posts WHERE id = $1${ownerClause}${visibilityClause}`,
      values,
    );
    const keys = result.rows[0] ? postImageKeys(result.rows[0]) : [];
    const key = keys[index.data];
    if (!key) return res.status(404).json({ error: 'Post image not found.' });
    if (!storage) return res.status(503).json({ error: 'Secure image storage is unavailable.' });
    const object = await storage.getObject({ key });
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(object.contentType)) {
      return res.status(415).json({ error: 'The stored post image has an unsupported format.' });
    }
    res.set({
      'Cache-Control': scope === 'public' ? 'public, max-age=300' : 'private, max-age=60',
      'Content-Type': object.contentType,
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(object.body);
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
           WHERE id = $1 AND status = 'published' AND approval_status = 'approved'
             AND visibility = 'public' AND published_at IS NOT NULL AND published_at <= NOW()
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
           AND post.approval_status = 'approved' AND post.visibility = 'public'
           AND post.published_at IS NOT NULL AND post.published_at <= NOW()`,
        [id.data],
      );
    if (!result.rows[0]) return res.status(404).json({ error: 'Post not found.' });
    res.set('Cache-Control', 'no-store');
    return res.json({ data: normalizePost(result.rows[0]) });
  };

  publicRouter.get('/posts', asyncHandler(listPublished));
  publicRouter.get('/posts/:id', asyncHandler(getPublished));
  publicRouter.get('/posts/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'public')));
  publicRouter.get('/content-categories', asyncHandler(async (_req, res) => {
    const result = await database.query(
      'SELECT id, name FROM content_categories WHERE is_active = TRUE ORDER BY LOWER(name), id',
    );
    res.set('Cache-Control', 'public, max-age=60');
    return res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
  }));
  publicRouter.use((_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.get('/', asyncHandler(listPublished));
  customerRouter.use('/manage', requireProviderPostPermission);
  customerRouter.get('/manage', asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return validationError(res, parsed.error);
    const { page, limit, status, category, search } = parsed.data;
    const values = [req.platformUser.id];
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
      database.query(`SELECT * FROM posts ${where} ORDER BY updated_at DESC, id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, limit, (page - 1) * limit]),
      database.query(`SELECT COUNT(*)::int AS total FROM posts ${where}`, values),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    return res.json({
      data: items.rows.map((row) => normalizePost(row, 'customer')),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      capabilities: { archiving: await supportsViewCounts(), viewCounts: await supportsViewCounts() },
    });
  }));
  customerRouter.get('/manage/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const result = await database.query('SELECT * FROM posts WHERE id = $1 AND author_id = $2', [id.data, req.platformUser.id]);
    if (!result.rows[0]) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(result.rows[0], 'customer') });
  }));
  customerRouter.get('/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'customer')));
  customerRouter.post('/manage', parseProviderUpload, asyncHandler(async (req, res) => {
    const parsed = providerPostContentSchema.safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    if (!await categoryIsActive(database, parsed.data.category)) return res.status(400).json({ error: 'Choose an active content category.' });
    const files = providerFiles(req);
    let uploadedKeys = [];
    try {
      uploadedKeys = await saveProviderImages(files, req.platformUser.id);
      const record = parsed.data;
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO posts
             (title, description, summary, category, image_url, status, is_featured, author_id, published_at,
              post_type, price, currency, availability, business_contact, location, visibility,
              approval_status, image_object_keys)
           VALUES ($1,$2,$3,$4,NULL,'draft',FALSE,$5,NULL,$6,$7,'ETB',$8,$9,$10,$11,'draft',$12::jsonb)
           RETURNING *`,
          [record.title, record.description, record.summary || null, record.category, req.platformUser.id,
            record.postType, record.price ?? null, record.availability, record.businessContact,
            record.location, record.visibility, JSON.stringify(uploadedKeys)],
        );
        await writePostAudit(transaction, req, 'post.created', inserted.rows[0].id, {
          status: 'draft', category: record.category, imageCount: uploadedKeys.length, role: 'customer',
        });
        return inserted.rows[0];
      });
      return res.status(201).json({ data: normalizePost(result, 'customer') });
    } catch (error) {
      await deleteProviderImages(uploadedKeys);
      throw error;
    }
  }));
  customerRouter.put('/manage/:id', parseProviderUpload, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = providerPostContentSchema.safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!parsed.success) return validationError(res, parsed.error);
    if (!await categoryIsActive(database, parsed.data.category)) return res.status(400).json({ error: 'Choose an active content category.' });
    const record = parsed.data;
    const files = providerFiles(req);
    let uploadedKeys = [];
    const updated = await database.inTransaction(async (transaction) => {
      const previous = await transaction.query('SELECT * FROM posts WHERE id = $1 AND author_id = $2 FOR UPDATE', [id.data, req.platformUser.id]);
      if (!previous.rows[0]) return null;
      uploadedKeys = await saveProviderImages(files, req.platformUser.id);
      const oldKeys = postImageKeys(previous.rows[0]);
      const retained = req.body?.retainedImageIndexes;
      let nextKeys = [...oldKeys, ...uploadedKeys];
      if (retained !== undefined) {
        let indexes;
        try { indexes = JSON.parse(retained); } catch { return { invalid: true }; }
        if (!Array.isArray(indexes) || indexes.some((index) => !Number.isInteger(index) || index < 0)) return { invalid: true };
        nextKeys = [...indexes.map((index) => oldKeys[index]).filter(Boolean), ...uploadedKeys];
      }
      if (nextKeys.length > 5) return { tooMany: true };
      const result = await transaction.query(
        `UPDATE posts SET title=$1, description=$2, summary=$3, category=$4, post_type=$5, price=$6,
         currency='ETB', availability=$7, business_contact=$8, location=$9, visibility=$10,
         image_object_keys=$11::jsonb, status='draft', approval_status='draft', rejection_reason=NULL,
         published_at=NULL, image_url=NULL
         WHERE id=$12 AND author_id=$13 RETURNING *`,
        [record.title, record.description, record.summary || null, record.category, record.postType,
          record.price ?? null, record.availability, record.businessContact, record.location,
          record.visibility, JSON.stringify(nextKeys), id.data, req.platformUser.id],
      );
      await writePostAudit(transaction, req, 'post.updated', id.data, { role: 'customer', category: record.category, imageCount: nextKeys.length });
      return { post: result.rows[0], oldKeys, nextKeys };
    }).catch(async (error) => {
      await deleteProviderImages(uploadedKeys);
      throw error;
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    if (updated.invalid) return res.status(400).json({ error: 'The selected post images are invalid.' });
    if (updated.tooMany) return res.status(400).json({ error: 'A post can contain up to five images.' });
    await deleteProviderImages(updated.oldKeys.filter((key) => !updated.nextKeys.includes(key)));
    return res.json({ data: normalizePost(updated.post, 'customer') });
  }));
  customerRouter.post('/manage/:id/submit', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query('SELECT status FROM posts WHERE id=$1 AND author_id=$2 FOR UPDATE', [id.data, req.platformUser.id]);
      if (!selected.rows[0]) return null;
      if (selected.rows[0].status !== 'draft') return { conflict: true };
      const result = await transaction.query("UPDATE posts SET approval_status='pending', rejection_reason=NULL WHERE id=$1 AND author_id=$2 RETURNING *", [id.data, req.platformUser.id]);
      await writePostAudit(transaction, req, 'post.submitted_for_review', id.data, { role: 'customer', approvalStatus: 'pending' });
      return { post: result.rows[0] };
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    if (updated.conflict) return res.status(409).json({ error: 'Only draft posts can be submitted for review.' });
    return res.status(202).json({ data: normalizePost(updated.post, 'customer') });
  }));
  customerRouter.delete('/manage/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const deleted = await database.inTransaction(async (transaction) => {
      const result = await transaction.query('DELETE FROM posts WHERE id=$1 AND author_id=$2 RETURNING id,image_url,image_object_keys,status,category', [id.data, req.platformUser.id]);
      if (!result.rows[0]) return null;
      await writePostAudit(transaction, req, 'post.deleted', result.rows[0].id, { role: 'customer', status: result.rows[0].status, category: result.rows[0].category });
      return result.rows[0];
    });
    if (!deleted) return res.status(404).json({ error: 'Post not found.' });
    await removeOldPostImage(deleted.image_url);
    await deleteProviderImages(postImageKeys(deleted));
    return res.status(204).end();
  }));
  customerRouter.get('/manage/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'customer')));
  customerRouter.post('/:id', (_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.put('/:id', (_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.patch('/:id', (_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.delete('/:id', (_req, res) => res.status(403).json({ error: 'Access denied.' }));
  customerRouter.get('/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'public')));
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
      data: items.rows.map((row) => normalizePost(row, 'admin')),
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
    return res.json({ data: normalizePost(result.rows[0], 'admin') });
  }));
  adminRouter.get('/posts/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'admin')));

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
        `UPDATE posts SET status = $1,
           approval_status = CASE WHEN $1::varchar = 'published' THEN 'approved' ELSE approval_status END,
           rejection_reason = CASE WHEN $1::varchar = 'published' THEN NULL ELSE rejection_reason END,
           published_at = CASE WHEN $1::varchar = 'published' THEN NOW() ELSE NULL END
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

  adminRouter.patch('/posts/:id/reject', requirePublishActionPermission, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = z.object({ reason: z.string().trim().max(1000).default('') }).strict().safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!body.success) return validationError(res, body.error);
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        'SELECT status FROM posts WHERE id = $1 FOR UPDATE',
        [id.data],
      );
      if (!selected.rows[0]) return null;
      const result = await transaction.query(
        `UPDATE posts SET status = 'draft', approval_status = 'rejected',
           rejection_reason = $1, published_at = NULL
         WHERE id = $2 RETURNING *`,
        [body.data.reason, id.data],
      );
      await writePostAudit(transaction, req, 'post.rejected', id.data, {
        reason: body.data.reason,
        fromStatus: selected.rows[0].status,
      });
      return result.rows[0];
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    return res.json({ data: normalizePost(updated, 'admin') });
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
        'DELETE FROM posts WHERE id = $1 RETURNING id, image_url, image_object_keys, status, category',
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
    await deleteProviderImages(postImageKeys(deleted));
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
      data: items.rows.map((row) => normalizePost(row, 'provider')),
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
    return res.json({ data: normalizePost(result.rows[0], 'provider') });
  }));
  providerRouter.get('/posts/:id/media/:index', asyncHandler((req, res) => sendPostMedia(req, res, 'provider')));

  providerRouter.post('/posts', parseProviderUpload, asyncHandler(async (req, res) => {
    const parsed = providerPostContentSchema.safeParse(req.body || {});
    if (!parsed.success) return validationError(res, parsed.error);
    if (!await categoryIsActive(database, parsed.data.category)) {
      return res.status(400).json({ error: 'Choose an active content category.' });
    }
    const idempotencyKeyValue = req.get('Idempotency-Key');
    const idempotencyKey = idempotencyKeyValue
      ? z.string().uuid().safeParse(idempotencyKeyValue)
      : null;
    if (idempotencyKey && !idempotencyKey.success) {
      return res.status(400).json({ error: 'The submission key is invalid.' });
    }
    const files = providerFiles(req);
    if (files.length > 5) return res.status(400).json({ error: 'Upload up to five images.' });
    if (idempotencyKey?.success) {
      const existing = await database.query(
        'SELECT * FROM posts WHERE author_id = $1 AND idempotency_key = $2',
        [req.platformUser.id, idempotencyKey.data],
      );
      if (existing.rows[0]) {
        return res.status(200).json({ data: normalizePost(existing.rows[0], 'provider') });
      }
    }
    let uploadedKeys = [];
    try {
      uploadedKeys = await saveProviderImages(files, req.platformUser.id);
      const record = parsed.data;
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO posts
             (title, description, summary, category, image_url, status, is_featured, author_id, published_at,
              post_type, price, currency, availability, business_contact, location, visibility,
              approval_status, image_object_keys, idempotency_key)
           VALUES ($1, $2, $3, $4, NULL, 'draft', FALSE, $5, NULL, $6, $7, $8, $9, $10, $11, $12,
              'draft', $13::jsonb, $14::uuid)
           ON CONFLICT (author_id, idempotency_key)
             WHERE author_id IS NOT NULL AND idempotency_key IS NOT NULL
             DO NOTHING
           RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category, req.platformUser.id,
            record.postType, record.price ?? null, record.currency, record.availability,
            record.businessContact, record.location, record.visibility, JSON.stringify(uploadedKeys),
            idempotencyKey?.success ? idempotencyKey.data : null,
          ],
        );
        if (!inserted.rows[0] && idempotencyKey?.success) {
          const existing = await transaction.query(
            'SELECT * FROM posts WHERE author_id = $1 AND idempotency_key = $2',
            [req.platformUser.id, idempotencyKey.data],
          );
          return { post: existing.rows[0], duplicate: true };
        }
        await writePostAudit(transaction, req, 'post.created', inserted.rows[0].id, {
          status: inserted.rows[0].status,
          category: inserted.rows[0].category,
          isFeatured: false,
          imageCount: uploadedKeys.length,
        });
        return { post: inserted.rows[0], duplicate: false };
      });
      if (result.duplicate) {
        await deleteProviderImages(uploadedKeys);
        return res.status(200).json({ data: normalizePost(result.post, 'provider') });
      }
      return res.status(201).json({ data: normalizePost(result.post, 'provider') });
    } catch (error) {
      await deleteProviderImages(uploadedKeys);
      throw error;
    }
  }));

  providerRouter.put('/posts/:id', parseProviderUpload, asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const contentBody = { ...(req.body || {}) };
    delete contentBody.retainedImageIndexes;
    delete contentBody.imageOrder;
    const parsed = providerPostContentSchema.safeParse(contentBody);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!parsed.success) return validationError(res, parsed.error);
    let retainedIndexes;
    if (req.body?.retainedImageIndexes !== undefined) {
      try {
        retainedIndexes = JSON.parse(req.body.retainedImageIndexes);
      } catch {
        return res.status(400).json({ error: 'The selected post images are invalid.' });
      }
      if (!Array.isArray(retainedIndexes)
        || retainedIndexes.some((index) => !Number.isInteger(index) || index < 0 || index > 4)
        || new Set(retainedIndexes).size !== retainedIndexes.length) {
        return res.status(400).json({ error: 'The selected post images are invalid.' });
      }
    }
    let imageOrder;
    if (req.body?.imageOrder !== undefined) {
      try {
        imageOrder = JSON.parse(req.body.imageOrder);
      } catch {
        return res.status(400).json({ error: 'The selected post images are invalid.' });
      }
      if (!Array.isArray(imageOrder)
        || imageOrder.length > 5
        || imageOrder.some((token) => typeof token !== 'string' || !/^(existing|upload):[0-4]$/.test(token))
        || new Set(imageOrder).size !== imageOrder.length) {
        return res.status(400).json({ error: 'The selected post images are invalid.' });
      }
    }
    const files = providerFiles(req);
    if (files.length > 5) return res.status(400).json({ error: 'Upload up to five images.' });
    if (imageOrder !== undefined) {
      const uploadIndexes = imageOrder
        .filter((token) => token.startsWith('upload:'))
        .map((token) => Number(token.slice('upload:'.length)))
        .sort((left, right) => left - right);
      if (uploadIndexes.length !== files.length
        || uploadIndexes.some((index, position) => index !== position)) {
        return res.status(400).json({ error: 'The selected post images are invalid.' });
      }
    }
    const record = parsed.data;
    let uploadedKeys = [];
    let updated;
    try {
      updated = await database.inTransaction(async (transaction) => {
        const previous = await transaction.query(
          `SELECT status, category, is_featured, image_url, image_object_keys FROM posts
           WHERE id = $1 AND author_id = $2 FOR UPDATE`,
          [id.data, req.platformUser.id],
        );
        if (!previous.rows[0]) return null;
        const categoryUnchanged = previous.rows[0].category.trim().toLowerCase() === record.category.trim().toLowerCase();
        if (!categoryUnchanged && !await categoryIsActive(transaction, record.category)) {
          return { invalidCategory: true };
        }
        const oldKeys = postImageKeys(previous.rows[0]);
        const orderedExistingIndexes = imageOrder === undefined
          ? null
          : imageOrder
            .filter((token) => token.startsWith('existing:'))
            .map((token) => Number(token.slice('existing:'.length)));
        if (orderedExistingIndexes?.some((index) => index >= oldKeys.length)) {
          return { invalidImages: true };
        }
        const keptKeys = imageOrder !== undefined
          ? orderedExistingIndexes.map((index) => oldKeys[index])
          : retainedIndexes === undefined
            ? oldKeys
            : retainedIndexes.map((index) => oldKeys[index]).filter(Boolean);
        if (keptKeys.length + files.length > 5) return { tooManyImages: true };
        const keepLegacyImage = imageOrder !== undefined
          ? imageOrder.includes('existing:0')
          : retainedIndexes === undefined || retainedIndexes.includes(0);
        const removedKeys = oldKeys.filter((key) => !keptKeys.includes(key));
        if ((removedKeys.length || (previous.rows[0].image_url && !keepLegacyImage)) && !storage) {
          return { storageUnavailable: true };
        }
        uploadedKeys = await saveProviderImages(files, req.platformUser.id);
        const nextKeys = imageOrder === undefined
          ? [...keptKeys, ...uploadedKeys]
          : imageOrder.map((token) => {
            const [kind, rawIndex] = token.split(':');
            const index = Number(rawIndex);
            return kind === 'existing' ? oldKeys[index] : uploadedKeys[index];
          });
        const result = await transaction.query(
          `UPDATE posts SET title = $1, description = $2, summary = $3, category = $4,
             post_type = $5, price = $6, currency = $7, availability = $8,
             business_contact = $9, location = $10, visibility = $11,
             image_object_keys = $12::jsonb, status = 'draft', approval_status = 'draft',
             rejection_reason = NULL, published_at = NULL,
             image_url = CASE WHEN $15::boolean THEN NULL ELSE image_url END
           WHERE id = $13 AND author_id = $14 RETURNING *`,
          [
            record.title, record.description, record.summary || null, record.category,
            record.postType, record.price ?? null, record.currency, record.availability,
            record.businessContact, record.location, record.visibility, JSON.stringify(nextKeys),
            id.data, req.platformUser.id, Boolean(previous.rows[0].image_url && !keepLegacyImage),
          ],
        );
        await writePostAudit(transaction, req, 'post.updated', id.data, {
          fromStatus: previous.rows[0].status,
          toStatus: result.rows[0].status,
          category: result.rows[0].category,
          isFeatured: result.rows[0].is_featured,
          imageCount: nextKeys.length,
        });
        return { post: result.rows[0], oldKeys, nextKeys, previousImage: previous.rows[0].image_url };
      });
    } catch (error) {
      await deleteProviderImages(uploadedKeys);
      throw error;
    }
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    if (updated.invalidImages) return res.status(400).json({ error: 'The selected post images are invalid.' });
    if (updated.invalidCategory) return res.status(400).json({ error: 'Choose an active content category.' });
    if (updated.tooManyImages) return res.status(400).json({ error: 'A post can contain up to five images.' });
    if (updated.storageUnavailable) return res.status(503).json({ error: 'Secure image storage is unavailable; existing post images were not changed.' });
    const removedKeys = updated.oldKeys.filter((key) => !updated.nextKeys.includes(key));
    await deleteProviderImages(removedKeys);
    if (updated.previousImage && updated.previousImage !== updated.post.image_url) {
      await removeOldPostImage(updated.previousImage);
    }
    return res.json({ data: normalizePost(updated.post, 'provider') });
  }));

  providerRouter.patch('/posts/:id/publish', (_req, res) => (
    res.status(403).json({ error: 'Only Administrators can publish posts.' })
  ));

  providerRouter.post('/posts/:id/submit', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        'SELECT status, approval_status FROM posts WHERE id = $1 AND author_id = $2 FOR UPDATE',
        [id.data, req.platformUser.id],
      );
      if (!selected.rows[0]) return null;
      if (selected.rows[0].status !== 'draft') return { conflict: true };
      const result = await transaction.query(
        `UPDATE posts SET approval_status = 'pending', rejection_reason = NULL
         WHERE id = $1 AND author_id = $2 RETURNING *`,
        [id.data, req.platformUser.id],
      );
      await writePostAudit(transaction, req, 'post.submitted_for_review', id.data, {
        approvalStatus: result.rows[0].approval_status,
      });
      return { post: result.rows[0] };
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    if (updated.conflict) {
      return res.status(409).json({ error: 'Only draft posts can be submitted for review.' });
    }
    return res.status(202).json({ data: normalizePost(updated.post, 'provider') });
  }));

  providerRouter.post('/posts/:id/promotion-requests', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const body = z.object({
      placement: z.literal('featured').default('featured'),
      note: z.string().trim().max(1000).default(''),
    }).strict().safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    if (!body.success) return validationError(res, body.error);
    const updated = await database.inTransaction(async (transaction) => {
      const selected = await transaction.query(
        `SELECT status, approval_status, promotion_status, visibility
         FROM posts WHERE id = $1 AND author_id = $2 FOR UPDATE`,
        [id.data, req.platformUser.id],
      );
      if (!selected.rows[0]) return null;
      const previous = selected.rows[0];
      if (previous.status !== 'published' || previous.approval_status !== 'approved'
        || previous.visibility !== 'public') {
        return { conflict: true };
      }
      if (previous.promotion_status === 'requested') {
        const existing = await transaction.query(
          'SELECT * FROM posts WHERE id = $1 AND author_id = $2',
          [id.data, req.platformUser.id],
        );
        return { post: existing.rows[0], duplicate: true };
      }
      const result = await transaction.query(
        `UPDATE posts SET promotion_status = 'requested',
           promotion_request_note = $1, promotion_requested_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND author_id = $3 RETURNING *`,
        [body.data.note, id.data, req.platformUser.id],
      );
      await writePostAudit(transaction, req, 'post.promotion_requested', id.data, {
        placement: body.data.placement,
        note: body.data.note,
        status: 'requested',
      });
      return { post: result.rows[0], duplicate: false };
    });
    if (!updated) return res.status(404).json({ error: 'Post not found.' });
    if (updated.conflict) {
      return res.status(409).json({ error: 'Only approved published posts can request featured placement.' });
    }
    return res.status(updated.duplicate ? 200 : 202).json({ data: normalizePost(updated.post, 'provider') });
  }));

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
    return res.json({ data: normalizePost(updated, 'provider') });
  }));

  providerRouter.delete('/posts/:id', asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Post ID is invalid.' });
    const deleted = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        'DELETE FROM posts WHERE id = $1 AND author_id = $2 RETURNING id, image_url, image_object_keys, status, category',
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
    await deleteProviderImages(postImageKeys(deleted));
    return res.status(204).end();
  }));
  providerRouter.use((_req, res) => res.status(403).json({ error: 'Access denied.' }));

  return { publicRouter, customerRouter, adminRouter, providerRouter };
}
