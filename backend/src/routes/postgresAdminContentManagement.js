import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { getRequestId } from '../lib/requestContext.js';
import { requirePermission } from '../middleware/rbac.js';

const idSchema = z.coerce.number().int().positive();
const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(''),
}).strict();
const categoryStatusSchema = z.object({ isActive: z.boolean() }).strict();
const contentListSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(5),
  q: z.string().trim().max(120).optional(),
  type: z.enum(['post', 'homepage', 'banner']).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  author: z.string().trim().max(120).optional(),
  status: z.enum(['published', 'draft', 'pending_review', 'archived']).optional(),
  sortBy: z.enum(['created_at', 'title', 'published_at', 'content_type']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict();
const contentSortColumns = {
  created_at: 'content.created_at',
  title: 'content.title',
  published_at: 'content.published_at',
  content_type: 'content.content_type',
};

function invalidRequest(res, error) {
  return res.status(400).json({
    error: 'Check the content management request and try again.',
    details: error.issues?.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

function categoryConflict(error) {
  return error.code === '23505' || error.constraint === 'content_categories_normalized_name_idx';
}

async function writeAudit(transaction, req, action, entityId, details) {
  await transaction.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
     VALUES ($1, $2, 'content_category', $3, $4::jsonb, $5, $6)`,
    [req.admin.id, action, String(entityId), JSON.stringify(details), req.ip || null, getRequestId()],
  );
}

const contentRows = `
  SELECT 'post'::text AS content_type, ('post:' || post.id::text) AS content_key,
         post.id, post.title, COALESCE(post.summary, post.description) AS description,
         post.category, COALESCE(author.full_name, 'EventHub') AS author_name,
         post.created_at, post.published_at,
         CASE WHEN post.status = 'draft' AND EXISTS (
           SELECT 1 FROM user_roles assignment
           JOIN roles role ON role.id = assignment.role_id
           WHERE assignment.user_id = post.author_id AND LOWER(role.name) = 'provider'
         ) THEN 'pending_review' ELSE post.status END AS status,
         post.is_featured, post.image_url
  FROM posts post
  LEFT JOIN users author ON author.id = post.author_id
  UNION ALL
  SELECT 'homepage'::text, ('homepage:' || content.id::text), content.id,
         content.title, content.short_description, content.category,
         COALESCE(author.full_name, 'EventHub'), content.created_at,
         content.published_at, content.status, content.is_featured,
         CASE WHEN content.image_data IS NOT NULL
           THEN '/api/admin/homepage-content/' || content.id::text || '/image'
           ELSE content.image_url END
  FROM homepage_content content
  LEFT JOIN users author ON author.id = content.created_by
  UNION ALL
  SELECT 'banner'::text, ('banner:' || slide.id::text), slide.id,
         COALESCE(NULLIF(BTRIM(slide.alt_text), ''), 'Homepage banner'),
         slide.link_url, 'Banner'::text, 'EventHub'::text,
         slide.created_at, NULL::timestamptz,
         CASE WHEN slide.is_active THEN 'published' ELSE 'draft' END,
         FALSE, '/api/admin/hero-slides/' || slide.id::text || '/image'
  FROM hero_slides slide`;

function contentFilters(query) {
  const clauses = [];
  const values = [];
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };
  if (query.q) {
    const term = bind(`%${query.q}%`);
    clauses.push(`(content.title ILIKE ${term} OR content.description ILIKE ${term})`);
  }
  if (query.type) clauses.push(`content.content_type = ${bind(query.type)}`);
  if (query.category) clauses.push(`content.category = ${bind(query.category)}`);
  if (query.author) clauses.push(`content.author_name ILIKE ${bind(`%${query.author}%`)}`);
  if (query.status) clauses.push(`content.status = ${bind(query.status)}`);
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
}

export function createPostgresAdminContentManagementRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/content-management/overview', requirePermission('posts.view'), async (_req, res, next) => {
    try {
      const result = await database.query(`
        SELECT
          (SELECT COUNT(*) FROM posts) +
          (SELECT COUNT(*) FROM homepage_content) +
          (SELECT COUNT(*) FROM hero_slides) AS total_content,
          (SELECT COUNT(*) FROM posts WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= NOW()) +
          (SELECT COUNT(*) FROM homepage_content WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= NOW()) +
          (SELECT COUNT(*) FROM hero_slides WHERE is_active = TRUE) AS published_content,
          (SELECT COUNT(*) FROM posts WHERE status = 'draft' AND NOT EXISTS (
             SELECT 1 FROM user_roles assignment JOIN roles role ON role.id = assignment.role_id
             WHERE assignment.user_id = posts.author_id AND LOWER(role.name) = 'provider'
           )) +
          (SELECT COUNT(*) FROM homepage_content WHERE status = 'draft') +
          (SELECT COUNT(*) FROM hero_slides WHERE is_active = FALSE) AS draft_content,
          (SELECT COUNT(*) FROM posts WHERE status = 'draft' AND EXISTS (
             SELECT 1 FROM user_roles assignment JOIN roles role ON role.id = assignment.role_id
             WHERE assignment.user_id = posts.author_id AND LOWER(role.name) = 'provider'
           )) AS pending_review,
          (SELECT COUNT(*) FROM posts WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= NOW() AND is_featured = TRUE) +
          (SELECT COUNT(*) FROM homepage_content WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= NOW() AND is_featured = TRUE) AS featured_content
      `);
      const counts = result.rows[0] || {};
      return res.json({
        data: {
          total: Number(counts.total_content || 0),
          published: Number(counts.published_content || 0),
          drafts: Number(counts.draft_content || 0),
          pendingReview: Number(counts.pending_review || 0),
          featured: Number(counts.featured_content || 0),
        },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/content-management', requirePermission('posts.view'), async (req, res, next) => {
    const parsed = contentListSchema.safeParse(req.query);
    if (!parsed.success) return invalidRequest(res, parsed.error);
    const { page, pageSize, sortBy, sortDirection } = parsed.data;
    const { where, values } = contentFilters(parsed.data);
    try {
      const [count, rows] = await Promise.all([
        database.query(
          `WITH content AS (${contentRows})
           SELECT COUNT(*)::int AS total FROM content ${where}`,
          values,
        ),
        database.query(
          `WITH content AS (${contentRows})
           SELECT content.*, COUNT(*) OVER()::int AS total
           FROM content ${where}
           ORDER BY ${contentSortColumns[sortBy]} ${sortDirection.toUpperCase()}, content.content_type, content.id DESC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, pageSize, (page - 1) * pageSize],
        ),
      ]);
      const total = Number(count.rows[0]?.total || 0);
      return res.json({
        data: rows.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          contentKey: row.content_key,
          isFeatured: Boolean(row.is_featured),
          imageUrl: row.image_url || null,
        })),
        pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/content-categories', requirePermission('posts.view'), async (_req, res, next) => {
    try {
      const result = await database.query(
        `SELECT category.id, category.name, category.description, category.is_active,
                category.created_at, category.updated_at,
                ((SELECT COUNT(*) FROM posts post WHERE LOWER(BTRIM(post.category)) = LOWER(BTRIM(category.name))) +
                 (SELECT COUNT(*) FROM homepage_content content WHERE LOWER(BTRIM(content.category)) = LOWER(BTRIM(category.name))))::int AS content_count
         FROM content_categories category
         ORDER BY LOWER(category.name), category.id`,
      );
      return res.json({
        data: result.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          isActive: Boolean(row.is_active),
          contentCount: Number(row.content_count || 0),
        })),
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/content-categories', requirePermission('posts.create'), async (req, res, next) => {
    const parsed = categorySchema.safeParse(req.body || {});
    if (!parsed.success) return invalidRequest(res, parsed.error);
    try {
      const result = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO content_categories (name, description, created_by, updated_by)
           VALUES ($1, NULLIF($2, ''), $3, $3)
           RETURNING id, name, description, is_active, created_at, updated_at`,
          [parsed.data.name, parsed.data.description, req.admin.id],
        );
        await writeAudit(transaction, req, 'content_category.created', inserted.rows[0].id, parsed.data);
        return inserted.rows[0];
      });
      return res.status(201).json({
        data: { ...result, id: Number(result.id), isActive: Boolean(result.is_active), contentCount: 0 },
      });
    } catch (error) {
      if (categoryConflict(error)) return res.status(409).json({ error: 'A content category with this name already exists.' });
      return next(error);
    }
  });

  router.patch('/content-categories/:id', requirePermission('posts.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = categorySchema.partial().safeParse(req.body || {});
    if (!id.success || !parsed.success || !Object.keys(parsed.data).length) {
      return res.status(400).json({ error: 'Provide a valid category ID and updated category fields.' });
    }
    try {
      const result = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name, description FROM content_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const previous = selected.rows[0];
        if (!previous) return null;
        const name = parsed.data.name ?? previous.name;
        const description = parsed.data.description ?? previous.description ?? '';
        const updated = await transaction.query(
          `UPDATE content_categories
           SET name = $1, description = NULLIF($2, ''), updated_by = $3
           WHERE id = $4
           RETURNING id, name, description, is_active, created_at, updated_at`,
          [name, description, req.admin.id, id.data],
        );
        if (name !== previous.name) {
          await transaction.query(
            'UPDATE posts SET category = $1 WHERE LOWER(BTRIM(category)) = LOWER(BTRIM($2))',
            [name, previous.name],
          );
          await transaction.query(
            'UPDATE homepage_content SET category = $1 WHERE LOWER(BTRIM(category)) = LOWER(BTRIM($2))',
            [name, previous.name],
          );
        }
        await writeAudit(transaction, req, 'content_category.updated', id.data, {
          fromName: previous.name,
          toName: name,
          descriptionChanged: parsed.data.description !== undefined,
        });
        return updated.rows[0];
      });
      if (!result) return res.status(404).json({ error: 'Content category not found.' });
      return res.json({
        data: { ...result, id: Number(result.id), isActive: Boolean(result.is_active) },
      });
    } catch (error) {
      if (categoryConflict(error)) return res.status(409).json({ error: 'A content category with this name already exists.' });
      return next(error);
    }
  });

  router.patch('/content-categories/:id/status', requirePermission('posts.edit'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = categoryStatusSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Provide a valid category status.' });
    try {
      const result = await database.inTransaction(async (transaction) => {
        const updated = await transaction.query(
          `UPDATE content_categories SET is_active = $1, updated_by = $2
           WHERE id = $3
           RETURNING id, name, description, is_active, created_at, updated_at`,
          [parsed.data.isActive, req.admin.id, id.data],
        );
        if (!updated.rows[0]) return null;
        await writeAudit(transaction, req, 'content_category.status_changed', id.data, {
          isActive: parsed.data.isActive,
        });
        return updated.rows[0];
      });
      if (!result) return res.status(404).json({ error: 'Content category not found.' });
      return res.json({ data: { ...result, id: Number(result.id), isActive: Boolean(result.is_active) } });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/content-categories/:id', requirePermission('posts.delete'), async (req, res, next) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Content category ID is invalid.' });
    try {
      const result = await database.inTransaction(async (transaction) => {
        const selected = await transaction.query(
          'SELECT id, name FROM content_categories WHERE id = $1 FOR UPDATE',
          [id.data],
        );
        const category = selected.rows[0];
        if (!category) return { missing: true };
        const usage = await transaction.query(
          `SELECT ((SELECT COUNT(*) FROM posts WHERE LOWER(BTRIM(category)) = LOWER(BTRIM($1))) +
                   (SELECT COUNT(*) FROM homepage_content WHERE LOWER(BTRIM(category)) = LOWER(BTRIM($1))))::int AS total`,
          [category.name],
        );
        const count = Number(usage.rows[0]?.total || 0);
        if (count > 0) return { inUse: count };
        await writeAudit(transaction, req, 'content_category.deleted', id.data, { name: category.name });
        await transaction.query('DELETE FROM content_categories WHERE id = $1', [id.data]);
        return { deleted: true };
      });
      if (result.missing) return res.status(404).json({ error: 'Content category not found.' });
      if (result.inUse) return res.status(409).json({ error: `This category is used by ${result.inUse} content item(s). Deactivate it instead.` });
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  const publicRouter = Router();
  publicRouter.get('/content-categories', async (_req, res, next) => {
    try {
      const result = await database.query(
        `SELECT id, name, description FROM content_categories
         WHERE is_active = TRUE ORDER BY LOWER(name), id`,
      );
      res.set('Cache-Control', 'public, max-age=60');
      return res.json({ data: result.rows.map((row) => ({ ...row, id: Number(row.id) })) });
    } catch (error) {
      return next(error);
    }
  });

  return { router, publicRouter };
}
