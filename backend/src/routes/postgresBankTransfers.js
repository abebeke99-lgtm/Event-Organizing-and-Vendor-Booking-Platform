import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const transferStatuses = ['pending', 'completed', 'rejected', 'failed', 'cancelled'];
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
});
const idSchema = z.coerce.number().int().positive();
const accountLabel = z.string().trim().min(2).max(120).refine(
  (value) => !/\d{5,}/.test(value),
  'Use an account label; do not enter an unmasked account number.',
);

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function sendCsv(res, rows) {
  const headers = [
    'Transfer ID', 'Reference', 'Date', 'Source account', 'Sender',
    'Destination account', 'Receiver', 'Amount', 'Currency', 'Status',
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="bank-transfers.csv"');
  res.send([headers, ...rows.map((row) => [
    row.id, row.reference, row.created_at, row.from_account, row.sender_name,
    row.to_account, row.receiver_name, row.amount, row.currency, row.status,
  ])].map((row) => row.map(csvCell).join(',')).join('\r\n'));
}

function transferFilters(query, startIndex = 0) {
  const values = [];
  const clauses = [];
  const bind = (value) => {
    values.push(value);
    return `$${startIndex + values.length}`;
  };
  if (query.status && query.status !== 'all') clauses.push(`t.status = ${bind(query.status)}`);
  if (query.dateFrom) clauses.push(`t.created_at >= ${bind(query.dateFrom)}::date`);
  if (query.dateTo) clauses.push(`t.created_at < (${bind(query.dateTo)}::date + INTERVAL '1 day')`);
  if (query.q) {
    const search = bind(`%${query.q}%`);
    clauses.push(`(t.reference ILIKE ${search} OR t.from_account ILIKE ${search}
      OR t.to_account ILIKE ${search} OR t.sender_name ILIKE ${search} OR t.receiver_name ILIKE ${search})`);
  }
  return { values, where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '' };
}

const selectTransfers = `
  SELECT t.id, t.from_account, t.to_account, t.sender_name, t.receiver_name,
         t.sender_user_id, t.receiver_user_id, t.amount, t.currency, t.reference,
         t.status, t.decision_reason, t.created_at, t.decided_at,
         sender.email AS sender_email, receiver.email AS receiver_email
  FROM bank_transfers t
  LEFT JOIN users sender ON sender.id = t.sender_user_id
  LEFT JOIN users receiver ON receiver.id = t.receiver_user_id`;

export function createPostgresBankTransfersRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }

  const router = Router();

  router.get('/', requirePermission('payments.view'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
      q: z.string().trim().max(120).optional(),
      status: z.enum(['all', ...transferStatuses]).default('all'),
      dateFrom: dateOnly.optional(),
      dateTo: dateOnly.optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Transfer filters are invalid.' });
    }

    const query = parsed.data;
    const { values, where } = transferFilters(query);
    const countResult = await database.query(
      `SELECT COUNT(*)::int AS total FROM bank_transfers t ${where}`,
      values,
    );
    const rowsResult = await database.query(
      `${selectTransfers} ${where}
       ORDER BY t.created_at DESC, t.id DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, query.pageSize, (query.page - 1) * query.pageSize],
    );
    return res.json({
      data: rowsResult.rows,
      pagination: { page: query.page, pageSize: query.pageSize, total: Number(countResult.rows[0]?.total || 0) },
    });
  }));

  router.get('/accounts/summary', requirePermission('payments.reports'), asyncHandler(async (_req, res) => {
    const result = await database.query(
      `SELECT account, currency,
              SUM(incoming)::numeric AS incoming,
              SUM(outgoing)::numeric AS outgoing,
              SUM(incoming - outgoing)::numeric AS balance
       FROM (
         SELECT to_account AS account, currency,
                amount AS incoming, 0::numeric AS outgoing
         FROM bank_transfers WHERE status = 'completed'
         UNION ALL
         SELECT from_account AS account, currency,
                0::numeric AS incoming, amount AS outgoing
         FROM bank_transfers WHERE status = 'completed'
       ) transfers
       GROUP BY account, currency ORDER BY account, currency`,
    );
    return res.json({ data: result.rows });
  }));

  router.get('/export', requirePermission('payments.export'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      q: z.string().trim().max(120).optional(),
      status: z.enum(['all', ...transferStatuses]).default('all'),
      dateFrom: dateOnly.optional(),
      dateTo: dateOnly.optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Transfer export filters are invalid.' });
    }
    const { values, where } = transferFilters(parsed.data);
    const result = await database.query(`${selectTransfers} ${where} ORDER BY t.created_at DESC, t.id DESC`, values);
    return sendCsv(res, result.rows);
  }));

  router.post('/', requirePermission('payments.manage'), asyncHandler(async (req, res) => {
    if (typeof database.inTransaction !== 'function') {
      return res.status(503).json({ error: 'Transfer recording is unavailable because transaction support is not configured.' });
    }
    const parsed = z.object({
      fromAccount: accountLabel,
      toAccount: accountLabel,
      senderName: z.string().trim().min(1).max(160),
      receiverName: z.string().trim().min(1).max(160),
      senderUserId: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
      receiverUserId: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
      amount: z.coerce.number().finite().positive().max(1000000000).refine(
        (value) => Number.isInteger(value * 100),
        'Use no more than two decimal places.',
      ),
      currency: z.string().trim().length(3).regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).default('ETB'),
      reference: z.string().trim().min(1).max(120).optional(),
      idempotencyKey: z.string().uuid(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Transfer details are invalid.' });
    const input = parsed.data;
    const reference = input.reference || `TRF-${randomUUID()}`;
    const amount = input.amount.toFixed(2);
    const actorId = req.admin?.id || req.user?.id;
    if (!actorId) return res.status(401).json({ error: 'Administrator identity is unavailable.' });

    const created = await database.inTransaction(async (transaction) => {
      const existing = await transaction.query(
        `SELECT id, reference, from_account, to_account, sender_name, receiver_name,
                sender_user_id, receiver_user_id,
                amount, currency, status
         FROM bank_transfers WHERE idempotency_key = $1 FOR UPDATE`,
        [input.idempotencyKey],
      );
      if (existing.rows.length) {
        const row = existing.rows[0];
        if ((input.reference && row.reference !== input.reference)
          || row.from_account !== input.fromAccount || row.to_account !== input.toAccount
          || row.sender_name !== input.senderName || row.receiver_name !== input.receiverName
          || Number(row.sender_user_id || 0) !== Number(input.senderUserId || 0)
          || Number(row.receiver_user_id || 0) !== Number(input.receiverUserId || 0)
          || Number(row.amount) !== Number(amount) || row.currency !== input.currency) {
          return { conflict: true };
        }
        return { row, replay: true };
      }

      const result = await transaction.query(
        `INSERT INTO bank_transfers
           (from_account, to_account, sender_name, receiver_name, sender_user_id, receiver_user_id,
            amount, currency, reference, idempotency_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT DO NOTHING
         RETURNING id, reference, amount, currency, status, created_at`,
        [input.fromAccount, input.toAccount, input.senderName, input.receiverName,
          input.senderUserId || null, input.receiverUserId || null, amount, input.currency,
          reference, input.idempotencyKey, actorId],
      );
      if (!result.rows.length) {
        const replayResult = await transaction.query(
          `SELECT id, reference, from_account, to_account, sender_name, receiver_name,
                  sender_user_id, receiver_user_id,
                  amount, currency, status
           FROM bank_transfers WHERE idempotency_key = $1`,
          [input.idempotencyKey],
        );
        const row = replayResult.rows[0];
        if (!row || (input.reference && row.reference !== input.reference)
          || row.from_account !== input.fromAccount || row.to_account !== input.toAccount
          || row.sender_name !== input.senderName || row.receiver_name !== input.receiverName
          || Number(row.sender_user_id || 0) !== Number(input.senderUserId || 0)
          || Number(row.receiver_user_id || 0) !== Number(input.receiverUserId || 0)
          || Number(row.amount) !== Number(amount) || row.currency !== input.currency) {
          return { conflict: true };
        }
        return { row, replay: true };
      }
      const row = result.rows[0];
      await transaction.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, 'financial.transfer.created', 'bank_transfer', $2, $3::jsonb, $4)`,
        [actorId, String(row.id), JSON.stringify({ reference, amount, currency: input.currency }), req.ip || null],
      );
      return { row, replay: false };
    });

    if (created.conflict) return res.status(409).json({ error: 'This idempotency key was already used for a different transfer.' });
    return res.status(created.replay ? 200 : 201).json({ success: true, data: created.row, replayed: created.replay });
  }));

  router.patch('/:id/decision', requirePermission('payments.process'), asyncHandler(async (req, res) => {
    if (typeof database.inTransaction !== 'function') {
      return res.status(503).json({ error: 'Transfer decisions are unavailable because transaction support is not configured.' });
    }
    const id = idSchema.safeParse(req.params.id);
    const parsed = z.discriminatedUnion('decision', [
      z.object({ decision: z.literal('approved') }).strict(),
      z.object({ decision: z.literal('rejected'), reason: z.string().trim().min(5).max(500) }).strict(),
    ]).safeParse(req.body);
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'Transfer decision is invalid.' });
    const actorId = req.admin?.id || req.user?.id;
    if (!actorId) return res.status(401).json({ error: 'Administrator identity is unavailable.' });

    const outcome = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `SELECT id, reference, status, amount, currency, receiver_user_id
         FROM bank_transfers WHERE id = $1 FOR UPDATE`,
        [id.data],
      );
      const transfer = result.rows[0];
      if (!transfer) return { missing: true };
      if (transfer.status !== 'pending') return { conflict: true };
      const nextStatus = parsed.data.decision === 'approved' ? 'completed' : 'rejected';
      const reason = parsed.data.decision === 'rejected' ? parsed.data.reason : null;
      const updated = await transaction.query(
        `UPDATE bank_transfers
         SET status = $2, decided_by = $3, decision_reason = $4, decided_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND status = 'pending'
         RETURNING id, reference, amount, currency, status, decision_reason, decided_at`,
        [id.data, nextStatus, actorId, reason],
      );
      if (!updated.rows.length) return { conflict: true };
      await transaction.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address)
         VALUES ($1, $2, 'bank_transfer', $3, $4::jsonb, $5)`,
        [actorId, `financial.transfer.${nextStatus}`, String(id.data),
          JSON.stringify({ reference: transfer.reference, reason }), req.ip || null],
      );
      if (transfer.receiver_user_id) {
        await transaction.query(
          `INSERT INTO notifications
             (user_id, title, message, status, notification_type, related_entity_type,
              related_entity_id, idempotency_key, delivery_channel, delivery_status)
           VALUES ($1, $2, $3, 'sent', 'financial_transfer', 'bank_transfer', $4,
                   $5, 'in_app', 'delivered')
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [transfer.receiver_user_id, nextStatus === 'completed' ? 'Transfer completed' : 'Transfer update',
            nextStatus === 'completed'
              ? `Transfer ${transfer.reference} has been completed.`
              : `Transfer ${transfer.reference} was rejected.`,
            String(id.data), `bank-transfer-${id.data}-${nextStatus}`],
        );
      }
      return { row: updated.rows[0] };
    });
    if (outcome.missing) return res.status(404).json({ error: 'Transfer not found.' });
    if (outcome.conflict) return res.status(409).json({ error: 'Only pending transfers can be decided.' });
    return res.json({ success: true, data: outcome.row });
  }));

  return router;
}

export default createPostgresBankTransfersRouter;
