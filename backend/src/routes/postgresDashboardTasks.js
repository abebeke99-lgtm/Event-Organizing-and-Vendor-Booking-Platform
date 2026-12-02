import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

const taskIdSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const taskSchema = z.object({
  title: z.string().trim().min(1).max(160),
}).strict();
const taskStatusSchema = z.object({
  status: z.enum(['open', 'completed']),
}).strict();

function mapTask(row) {
  return {
    id: Number(row.id),
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createPostgresDashboardTasksRouter({ database, resolveOwnerId }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function'
    || typeof resolveOwnerId !== 'function') {
    throw new TypeError('A PostgreSQL database adapter and task owner resolver are required.');
  }
  const router = Router();

  function ownerId(req, res) {
    const id = Number(resolveOwnerId(req));
    if (!Number.isSafeInteger(id) || id <= 0) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return id;
  }

  router.get('/', asyncHandler(async (req, res) => {
    const userId = ownerId(req, res);
    if (userId === null) return;
    const result = await normalizedDatabase.query(
      `SELECT id, title, status, created_at, updated_at
       FROM dashboard_tasks WHERE user_id = $1
       ORDER BY status, created_at DESC, id DESC`,
      [userId],
    );
    return res.json({ success: true, data: result.rows.map(mapTask) });
  }));

  router.post('/', asyncHandler(async (req, res) => {
    const userId = ownerId(req, res);
    if (userId === null) return;
    const parsed = taskSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Enter a task title up to 160 characters.' });
    const result = await normalizedDatabase.query(
      `INSERT INTO dashboard_tasks (user_id, title)
       VALUES ($1, $2)
       RETURNING id, title, status, created_at, updated_at`,
      [userId, parsed.data.title],
    );
    return res.status(201).json({ success: true, data: mapTask(result.rows[0]) });
  }));

  router.patch('/:id', asyncHandler(async (req, res) => {
    const userId = ownerId(req, res);
    if (userId === null) return;
    const id = taskIdSchema.safeParse(req.params.id);
    const parsed = taskStatusSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Choose a valid task status.' });
    const result = await normalizedDatabase.query(
      `UPDATE dashboard_tasks
       SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND user_id = $3
       RETURNING id, title, status, created_at, updated_at`,
      [parsed.data.status, id.data, userId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Task not found.' });
    return res.json({ success: true, data: mapTask(result.rows[0]) });
  }));

  router.delete('/:id', asyncHandler(async (req, res) => {
    const userId = ownerId(req, res);
    if (userId === null) return;
    const id = taskIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid task ID is required.' });
    const result = await normalizedDatabase.query(
      'DELETE FROM dashboard_tasks WHERE id = $1 AND user_id = $2 RETURNING id',
      [id.data, userId],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Task not found.' });
    return res.status(204).end();
  }));

  return router;
}
