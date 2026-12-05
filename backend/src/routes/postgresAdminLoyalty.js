import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { getRequestId } from '../lib/requestContext.js';
import { auditSeverityForAction, sanitizeAuditDetails } from '../lib/security.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const idSchema = z.coerce.number().int().positive();
const listSchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive']).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
}).strict();
const customerListSchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
}).strict();
const transactionListSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).strict();
const pointsAdjustmentSchema = z.object({
  direction: z.enum(['award', 'deduct']),
  points: z.coerce.number().int().min(1).max(1000000000),
  reason: z.string().trim().min(3).max(500),
}).strict();

const programFieldsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).default(''),
  points_per_100_spent: z.coerce.number().int().min(1).max(1000000),
  minimum_redemption_points: z.coerce.number().int().min(1).max(1000000000),
  redemption_value_per_100_points: z.coerce.number().finite().min(0.01).max(1000000)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-8, 'Use no more than two decimal places.'),
  is_active: z.boolean().default(true),
}).strict();

const programUpdateSchema = programFieldsSchema.partial().superRefine((value, context) => {
  if (!Object.keys(value).length) {
    context.addIssue({ code: 'custom', message: 'Provide at least one field to update.' });
  }
});

const editableColumns = {
  name: 'name',
  description: 'description',
  points_per_100_spent: 'points_per_100_spent',
  minimum_redemption_points: 'minimum_redemption_points',
  redemption_value_per_100_points: 'redemption_value_per_100_points',
  is_active: 'is_active',
};

function normalizeProgram(row) {
  return {
    ...row,
    id: Number(row.id),
    points_per_100_spent: Number(row.points_per_100_spent),
    minimum_redemption_points: Number(row.minimum_redemption_points),
    redemption_value_per_100_points: Number(row.redemption_value_per_100_points),
    is_active: Boolean(row.is_active),
  };
}

function validationResponse(res, parsed) {
  return res.status(400).json({
    error: 'Loyalty program details are invalid.',
    details: parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
  });
}

async function writeAudit(executor, { actorId, action, program, details, ip }) {
  await executor.query(
    `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
     VALUES ($1, $2, 'loyalty_program', $3, $4::jsonb, $5, $6, 'success', $7)`,
    [
      actorId,
      action,
      String(program.id),
      JSON.stringify(sanitizeAuditDetails(details)),
      ip || null,
      getRequestId(),
      auditSeverityForAction(action),
    ],
  );
}

function handleWriteError(res, error) {
  if (error?.code === '23505') {
    return res.status(409).json({ error: 'A loyalty program with that name already exists.' });
  }
  if (error?.status) return res.status(error.status).json({ error: error.message });
  throw error;
}

export function createPostgresAdminLoyaltyRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();

  router.get('/loyalty-programs', requirePermission('loyalty.view'), asyncHandler(async (req, res) => {
    const parsed = listSchema.safeParse(req.query);
    if (!parsed.success) return validationResponse(res, parsed);
    const query = parsed.data;
    const filters = [];
    const values = [];
    if (query.q) {
      values.push(`%${query.q}%`);
      filters.push(`(name ILIKE $${values.length} OR description ILIKE $${values.length})`);
    }
    if (query.status) {
      values.push(query.status === 'active');
      filters.push(`is_active = $${values.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const countValues = [...values];
    const rowsValues = [...values, query.pageSize, (query.page - 1) * query.pageSize];
    const [rows, count, summary] = await Promise.all([
      normalizedDatabase.query(
        `SELECT id, name, description, points_per_100_spent, minimum_redemption_points,
                redemption_value_per_100_points, is_active, created_at, updated_at
         FROM loyalty_programs ${where}
         ORDER BY updated_at DESC, id DESC
         LIMIT $${rowsValues.length - 1} OFFSET $${rowsValues.length}`,
        rowsValues,
      ),
      normalizedDatabase.query(
        `SELECT COUNT(*) AS total FROM loyalty_programs ${where}`,
        countValues,
      ),
      normalizedDatabase.query(
        `SELECT COUNT(*) AS total,
                COUNT(*) FILTER (WHERE is_active) AS active,
                COUNT(*) FILTER (WHERE NOT is_active) AS inactive
         FROM loyalty_programs`,
      ),
    ]);
    return res.json({
      data: rows.rows.map(normalizeProgram),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        total: Number(count.rows[0]?.total || 0),
      },
      summary: {
        total: Number(summary.rows[0]?.total || 0),
        active: Number(summary.rows[0]?.active || 0),
        inactive: Number(summary.rows[0]?.inactive || 0),
      },
    });
  }));

  router.get('/loyalty-customers', requirePermission('loyalty.view'), asyncHandler(async (req, res) => {
    const parsed = customerListSchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Customer search parameters are invalid.' });
    const { q, page, pageSize } = parsed.data;
    const values = [];
    const search = q ? `AND (u.full_name ILIKE $1 OR u.email ILIKE $1)` : '';
    if (q) values.push(`%${q}%`);
    const countResult = await normalizedDatabase.query(
      `SELECT COUNT(DISTINCT u.id) AS total
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       WHERE LOWER(TRIM(r.name)) = 'customer' ${search}`,
      values,
    );
    const rowValues = [...values, pageSize, (page - 1) * pageSize];
    const rows = await normalizedDatabase.query(
      `SELECT u.id, u.full_name, u.email, u.created_at,
              COALESCE(a.balance, 0)::BIGINT AS points_balance
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
       LEFT JOIN loyalty_points_accounts a ON a.user_id = u.id
       WHERE LOWER(TRIM(r.name)) = 'customer' ${search}
       GROUP BY u.id, a.balance
       ORDER BY u.full_name ASC, u.id ASC
       LIMIT $${rowValues.length - 1} OFFSET $${rowValues.length}`,
      rowValues,
    );
    return res.json({
      data: rows.rows.map((row) => ({ ...row, id: Number(row.id), points_balance: Number(row.points_balance) })),
      pagination: { page, pageSize, total: Number(countResult.rows[0]?.total || 0) },
    });
  }));

  router.get('/loyalty-customers/:id/transactions', requirePermission('loyalty.view'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = transactionListSchema.safeParse(req.query);
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'A valid customer ID and page are required.' });
    const customer = await normalizedDatabase.query(
      `SELECT u.id, u.full_name, u.email
       FROM users u
       WHERE u.id = $1 AND EXISTS (
         SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = u.id AND LOWER(TRIM(r.name)) = 'customer'
       )`,
      [id.data],
    );
    if (!customer.rows[0]) return res.status(404).json({ error: 'Customer account not found.' });
    const { page, pageSize } = parsed.data;
    const offset = (page - 1) * pageSize;
    const [transactions, count] = await Promise.all([
      normalizedDatabase.query(
        `SELECT id, points_delta, balance_after, reason, actor_id, created_at
         FROM loyalty_points_transactions WHERE user_id = $1
         ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
        [id.data, pageSize, offset],
      ),
      normalizedDatabase.query(
        'SELECT COUNT(*) AS total FROM loyalty_points_transactions WHERE user_id = $1',
        [id.data],
      ),
    ]);
    return res.json({
      customer: customer.rows[0],
      data: transactions.rows.map((row) => ({
        ...row,
        id: Number(row.id),
        points_delta: Number(row.points_delta),
        balance_after: Number(row.balance_after),
        actor_id: row.actor_id === null ? null : Number(row.actor_id),
      })),
      pagination: { page, pageSize, total: Number(count.rows[0]?.total || 0) },
    });
  }));

  router.post('/loyalty-customers/:id/adjustments', requirePermission('loyalty.adjust'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = pointsAdjustmentSchema.safeParse(req.body);
    if (!id.success) return res.status(400).json({ error: 'A valid customer ID is required.' });
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Provide a valid points adjustment and reason.',
        details: parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })),
      });
    }

    try {
      const adjustment = await normalizedDatabase.inTransaction(async (transaction) => {
        const customer = await transaction.query(
          `SELECT u.id, u.full_name, u.email
           FROM users u
           WHERE u.id = $1 AND EXISTS (
             SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
             WHERE ur.user_id = u.id AND LOWER(TRIM(r.name)) = 'customer'
           )
           FOR UPDATE`,
          [id.data],
        );
        if (!customer.rows[0]) throw Object.assign(new Error('Customer account not found.'), { status: 404 });

        await transaction.query(
          `INSERT INTO loyalty_points_accounts (user_id) VALUES ($1)
           ON CONFLICT (user_id) DO NOTHING`,
          [id.data],
        );
        const account = await transaction.query(
          'SELECT balance FROM loyalty_points_accounts WHERE user_id = $1 FOR UPDATE',
          [id.data],
        );
        const currentBalance = Number(account.rows[0]?.balance ?? 0);
        if (!Number.isSafeInteger(currentBalance) || currentBalance < 0) {
          throw new Error('The customer points balance is invalid.');
        }
        const delta = parsed.data.direction === 'award' ? parsed.data.points : -parsed.data.points;
        const balanceAfter = currentBalance + delta;
        if (balanceAfter < 0) {
          throw Object.assign(new Error('The customer does not have enough points for this deduction.'), { status: 409 });
        }
        if (!Number.isSafeInteger(balanceAfter)) {
          throw Object.assign(new Error('This points adjustment exceeds the supported balance limit.'), { status: 400 });
        }

        await transaction.query(
          'UPDATE loyalty_points_accounts SET balance = $1 WHERE user_id = $2',
          [balanceAfter, id.data],
        );
        const inserted = await transaction.query(
          `INSERT INTO loyalty_points_transactions
             (user_id, points_delta, balance_after, reason, actor_id)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, points_delta, balance_after, reason, actor_id, created_at`,
          [id.data, delta, balanceAfter, parsed.data.reason, req.admin.id],
        );
        const result = {
          customer: customer.rows[0],
          ...inserted.rows[0],
          id: Number(inserted.rows[0].id),
          points_delta: Number(inserted.rows[0].points_delta),
          balance_after: Number(inserted.rows[0].balance_after),
        };
        await transaction.query(
          `INSERT INTO audit_logs
             (actor_id, action, entity_type, entity_id, details, ip_address, request_id, outcome, severity)
           VALUES ($1, 'loyalty_points.adjusted', 'loyalty_points_account', $2, $3::jsonb, $4, $5, 'success', $6)`,
          [
            req.admin.id,
            String(id.data),
            JSON.stringify(sanitizeAuditDetails({
              direction: parsed.data.direction,
              points: parsed.data.points,
              reason: parsed.data.reason,
              balance_after: balanceAfter,
            })),
            req.ip || null,
            getRequestId(),
            auditSeverityForAction('loyalty_points.adjusted'),
          ],
        );
        return result;
      });
      return res.status(201).json({ data: adjustment });
    } catch (error) {
      if (error?.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }));

  router.post('/loyalty-programs', requirePermission('loyalty.create'), asyncHandler(async (req, res) => {
    const parsed = programFieldsSchema.safeParse(req.body);
    if (!parsed.success) return validationResponse(res, parsed);
    const fields = parsed.data;
    try {
      const program = await normalizedDatabase.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO loyalty_programs
             (name, description, points_per_100_spent, minimum_redemption_points,
              redemption_value_per_100_points, is_active, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
           RETURNING id, name, description, points_per_100_spent, minimum_redemption_points,
                     redemption_value_per_100_points, is_active, created_at, updated_at`,
          [
            fields.name,
            fields.description,
            fields.points_per_100_spent,
            fields.minimum_redemption_points,
            fields.redemption_value_per_100_points,
            fields.is_active,
            req.admin.id,
          ],
        );
        const programRow = normalizeProgram(inserted.rows[0]);
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'loyalty_program.created',
          program: programRow,
          details: { program: fields },
          ip: req.ip,
        });
        return programRow;
      });
      return res.status(201).json({ data: program });
    } catch (error) {
      return handleWriteError(res, error);
    }
  }));

  router.patch('/loyalty-programs/:id', requirePermission('loyalty.edit'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid loyalty program ID is required.' });
    const parsed = programUpdateSchema.safeParse(req.body);
    if (!parsed.success) return validationResponse(res, parsed);
    try {
      const program = await normalizedDatabase.inTransaction(async (transaction) => {
        const currentResult = await transaction.query(
          `SELECT id, name, description, points_per_100_spent, minimum_redemption_points,
                  redemption_value_per_100_points, is_active
           FROM loyalty_programs WHERE id = $1 FOR UPDATE`,
          [id.data],
        );
        if (!currentResult.rows[0]) {
          throw Object.assign(new Error('Loyalty program not found.'), { status: 404 });
        }
        const current = normalizeProgram(currentResult.rows[0]);
        const next = { ...current, ...parsed.data };
        const entries = Object.entries(parsed.data);
        const assignments = entries.map(([key], index) => `${editableColumns[key]} = $${index + 1}`);
        const values = entries.map(([, value]) => value);
        values.push(req.admin.id, id.data);
        const updated = await transaction.query(
          `UPDATE loyalty_programs
           SET ${assignments.join(', ')}, updated_by = $${values.length - 1}
           WHERE id = $${values.length}
           RETURNING id, name, description, points_per_100_spent, minimum_redemption_points,
                     redemption_value_per_100_points, is_active, created_at, updated_at`,
          values,
        );
        const programRow = normalizeProgram(updated.rows[0]);
        await writeAudit(transaction, {
          actorId: req.admin.id,
          action: 'loyalty_program.updated',
          program: programRow,
          details: {
            changedFields: entries.map(([key]) => key),
            before: Object.fromEntries(entries.map(([key]) => [key, current[key]])),
            after: Object.fromEntries(entries.map(([key]) => [key, next[key]])),
          },
          ip: req.ip,
        });
        return programRow;
      });
      return res.json({ data: program });
    } catch (error) {
      return handleWriteError(res, error);
    }
  }));

  return router;
}
