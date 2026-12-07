import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const paymentStatuses = [
  'pending',
  'authorized',
  'paid',
  'partially_refunded',
  'refunded',
  'refund_pending',
  'failed',
  'cancelled',
];
const summaryQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  granularity: z.enum(['day', 'week', 'month']).default('day'),
}).strict();
const transactionsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  status: z.enum(['all', ...paymentStatuses]).default('all'),
  search: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
}).strict();

function providerScope(req, _res, next) {
  req.user = req.platformUser;
  return requirePermission('payments.view_own')(req, _res, next);
}

function validDateRange(from, to) {
  const parsedFrom = new Date(`${from}T00:00:00.000Z`);
  const parsedTo = new Date(`${to}T00:00:00.000Z`);
  return !Number.isNaN(parsedFrom.getTime())
    && !Number.isNaN(parsedTo.getTime())
    && parsedFrom.toISOString().slice(0, 10) === from
    && parsedTo.toISOString().slice(0, 10) === to
    && from <= to;
}

function amount(value) {
  return Number(value || 0);
}

function paymentBaseWhere() {
  return `vp.user_id = $1
      AND p.created_at >= $2::date
      AND p.created_at < ($3::date + INTERVAL '1 day')`;
}

function paymentOwnerJoins() {
  return `FROM payments p
          JOIN bookings b ON b.id = p.booking_id
          JOIN vendor_profiles vp ON vp.id = b.vendor_id
          JOIN events e ON e.id = b.event_id
          JOIN users u ON u.id = e.organizer_id
          LEFT JOIN services s ON s.id = b.service_id
          LEFT JOIN LATERAL (
            SELECT COALESCE(SUM(r.amount), 0) AS refunded
            FROM refund_requests r
            WHERE r.payment_id = p.id AND r.status = 'succeeded'
          ) refunds ON TRUE`;
}

export function createPostgresProviderFinancialManagementRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  router.use(providerScope);

  router.get('/summary', asyncHandler(async (req, res) => {
    const parsed = summaryQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Financial summary filters are invalid.' });
    const { from, to, granularity } = parsed.data;
    if (!validDateRange(from, to)) return res.status(400).json({ error: 'End date must be on or after the start date.' });

    const settings = await database.query(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'",
    );
    const configuredCurrency = String(settings.rows[0]?.setting_value || 'ETB').trim().toUpperCase();
    const defaultCurrency = /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'ETB';
    const currency = parsed.data.currency || defaultCurrency;
    const values = [req.user.id, from, to, currency];
    const currencyOptionsValues = [req.user.id];
    const bucket = { day: 'day', week: 'week', month: 'month' }[granularity];
    const [summary, trend, services, currencies] = await Promise.all([
      database.query(
        `SELECT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) AS currency,
                COALESCE(SUM(p.amount - refunds.refunded)
                  FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS net_earnings,
                COALESCE(SUM(p.amount)
                  FILTER (WHERE p.status IN ('pending', 'authorized')), 0) AS pending_amount,
                COALESCE(SUM(refunds.refunded), 0) AS refunded_amount,
                COUNT(*) FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded'))::int AS paid_count,
                COUNT(*) FILTER (WHERE p.status IN ('pending', 'authorized'))::int AS pending_count
         ${paymentOwnerJoins()}
         WHERE ${paymentBaseWhere()}
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
         GROUP BY UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4))`,
        values,
      ),
      database.query(
        `SELECT DATE_TRUNC('${bucket}', p.created_at)::date AS period,
                COALESCE(SUM(p.amount - refunds.refunded)
                  FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS net_earnings,
                COALESCE(SUM(refunds.refunded), 0) AS refunded_amount
         ${paymentOwnerJoins()}
         WHERE ${paymentBaseWhere()}
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
         GROUP BY DATE_TRUNC('${bucket}', p.created_at)::date
         ORDER BY period`,
        values,
      ),
      database.query(
        `SELECT COALESCE(NULLIF(BTRIM(s.title), ''), b.service_description) AS service,
                COALESCE(SUM(p.amount - refunds.refunded), 0) AS net_earnings
         ${paymentOwnerJoins()}
         WHERE ${paymentBaseWhere()}
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
           AND p.status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY COALESCE(NULLIF(BTRIM(s.title), ''), b.service_description)
         ORDER BY net_earnings DESC, service
         LIMIT 8`,
        values,
      ),
      database.query(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE vp.user_id = $1
         ORDER BY currency`,
        currencyOptionsValues,
      ),
    ]);

    const totals = summary.rows[0] || {};
    return res.json({
      success: true,
      data: {
        currency,
        defaultCurrency,
        currencyOptions: currencies.rows.map((row) => row.currency),
        netEarnings: amount(totals.net_earnings),
        pendingPayments: amount(totals.pending_amount),
        refunded: amount(totals.refunded_amount),
        paidCount: Number(totals.paid_count || 0),
        pendingCount: Number(totals.pending_count || 0),
        trend: trend.rows.map((row) => ({
          period: row.period,
          netEarnings: amount(row.net_earnings),
          refunded: amount(row.refunded_amount),
        })),
        byService: services.rows.map((row) => ({
          service: row.service,
          amount: amount(row.net_earnings),
        })),
        payoutsConfigured: false,
        feesRecorded: false,
      },
    });
  }));

  router.get('/transactions', asyncHandler(async (req, res) => {
    const parsed = transactionsQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Transaction filters are invalid.' });
    const { from, to, currency, status, search, page, pageSize } = parsed.data;
    if (!validDateRange(from, to)) return res.status(400).json({ error: 'End date must be on or after the start date.' });

    const values = [req.user.id, from, to];
    const conditions = [paymentBaseWhere()];
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (currency) {
      const parameter = bind(currency);
      conditions.push(`UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) = ${parameter}`);
    }
    if (status !== 'all') conditions.push(`p.status = ${bind(status)}`);
    if (search) {
      const parameter = bind(`%${search}%`);
      conditions.push(`(
        COALESCE(p.provider_reference, '') ILIKE ${parameter}
        OR ('BK-' || LPAD(b.id::text, 6, '0')) ILIKE ${parameter}
        OR e.title ILIKE ${parameter}
        OR COALESCE(s.title, b.service_description) ILIKE ${parameter}
        OR u.full_name ILIKE ${parameter}
      )`);
    }
    const where = conditions.join(' AND ');
    const countResult = await database.query(
      `SELECT COUNT(*)::int AS total
       ${paymentOwnerJoins()}
       WHERE ${where}`,
      values,
    );
    const total = Number(countResult.rows[0]?.total || 0);
    const rows = await database.query(
      `SELECT p.id, p.booking_id, p.amount, p.currency, p.provider, p.provider_reference,
              p.status, p.created_at, b.service_description,
              COALESCE(s.title, b.service_description) AS service_name,
              e.title AS event_title, u.full_name AS customer_name,
              refunds.refunded AS refunded_amount
       ${paymentOwnerJoins()}
       WHERE ${where}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, (page - 1) * pageSize],
    );
    return res.json({
      success: true,
      data: rows.rows.map((row) => ({
        id: Number(row.id),
        bookingId: Number(row.booking_id),
        reference: row.provider_reference || `TRX-${row.id}`,
        bookingReference: `BK-${String(row.booking_id).padStart(6, '0')}`,
        booking: row.event_title,
        service: row.service_name,
        customer: row.customer_name,
        amount: amount(row.amount),
        refunded: amount(row.refunded_amount),
        currency: String(row.currency || 'ETB').trim().toUpperCase(),
        method: row.provider || '',
        status: row.status,
        date: row.created_at,
      })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  }));

  return router;
}
