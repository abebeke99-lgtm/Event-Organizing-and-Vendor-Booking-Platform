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
  granularity: z.enum(['day', 'week', 'month', 'year']).default('day'),
}).strict();
const transactionsQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  status: z.enum(['all', ...paymentStatuses]).default('all'),
  method: z.string().trim().max(50).optional(),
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
    && from <= to
    && (parsedTo.getTime() - parsedFrom.getTime()) / 86400000 <= 365;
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
          LEFT JOIN bookings b ON b.id = p.booking_id
          LEFT JOIN events e ON e.id = b.event_id
          LEFT JOIN product_orders po ON po.id = p.order_id
          JOIN vendor_profiles vp ON vp.id = COALESCE(b.vendor_id, po.vendor_id)
          JOIN users u ON u.id = COALESCE(e.organizer_id, po.customer_id)
          LEFT JOIN services s ON s.id = b.service_id
          LEFT JOIN product_order_items poi ON poi.order_id = po.id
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
    const bucket = { day: 'day', week: 'week', month: 'month', year: 'year' }[granularity];
    const [summary, totalRevenue, trend, services, events, products, currencies, statuses, monthlyRevenue] = await Promise.all([
      database.query(
        `SELECT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) AS currency,
                COALESCE(SUM(p.amount)
                  FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS gross_revenue,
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
        `SELECT COALESCE(SUM(p.amount)
                  FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS total_revenue
         FROM payments p
         LEFT JOIN bookings b ON b.id = p.booking_id
         LEFT JOIN product_orders po ON po.id = p.order_id
         JOIN vendor_profiles vp ON vp.id = COALESCE(b.vendor_id, po.vendor_id)
         WHERE vp.user_id = $1
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $2)) = $2`,
        [req.user.id, currency],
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
           AND b.id IS NOT NULL
           AND p.status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY COALESCE(NULLIF(BTRIM(s.title), ''), b.service_description)
         ORDER BY net_earnings DESC, service
         LIMIT 8`,
        values,
      ),
      database.query(
        `SELECT e.title AS event, COALESCE(SUM(p.amount - refunds.refunded), 0) AS net_earnings
         ${paymentOwnerJoins()}
         WHERE ${paymentBaseWhere()}
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
           AND e.id IS NOT NULL
           AND p.status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY e.title ORDER BY net_earnings DESC, e.title LIMIT 8`,
        values,
      ),
      database.query(
        `SELECT poi.product_name_snapshot AS product,
                COALESCE(SUM(p.amount - refunds.refunded), 0) AS net_earnings
         ${paymentOwnerJoins()}
         WHERE ${paymentBaseWhere()}
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
           AND po.id IS NOT NULL
           AND p.status IN ('paid', 'partially_refunded', 'refunded')
         GROUP BY poi.product_name_snapshot ORDER BY net_earnings DESC, product LIMIT 8`,
        values,
      ),
      database.query(
        `SELECT DISTINCT UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB')) AS currency
         ${paymentOwnerJoins()}
         WHERE vp.user_id = $1
         ORDER BY currency`,
        currencyOptionsValues,
      ),
      database.query(
         `SELECT p.status, COUNT(*)::int AS count, COALESCE(SUM(p.amount), 0)::numeric AS amount
          ${paymentOwnerJoins()}
          WHERE ${paymentBaseWhere()}
            AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $4)) = $4
          GROUP BY p.status ORDER BY p.status`,
         values,
      ),
      database.query(
         `SELECT COALESCE(SUM(p.amount - refunds.refunded)
                   FILTER (WHERE p.status IN ('paid', 'partially_refunded', 'refunded')), 0) AS net_earnings
          ${paymentOwnerJoins()}
          WHERE vp.user_id = $1
            AND p.created_at >= DATE_TRUNC('month', CURRENT_DATE)
            AND p.created_at < DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'
             AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $2)) = $2`,
          [req.user.id, currency],
      ),
    ]);

    const totals = summary.rows[0] || {};
    const paymentStatusCounts = statuses.rows.map((row) => ({
      status: row.status,
      count: Number(row.count || 0),
      amount: amount(row.amount),
    }));
    return res.json({
      success: true,
      data: {
        currency,
        defaultCurrency,
        currencyOptions: currencies.rows.map((row) => row.currency),
        totalRevenue: amount(totalRevenue.rows[0]?.total_revenue),
        grossRevenue: amount(totals.gross_revenue),
        netEarnings: amount(totals.net_earnings),
        monthlyRevenue: amount(monthlyRevenue.rows[0]?.net_earnings),
        pendingPayments: amount(totals.pending_amount),
        refunded: amount(totals.refunded_amount),
        paidCount: Number(totals.paid_count || 0),
        pendingCount: Number(totals.pending_count || 0),
        totalPayments: paymentStatusCounts.reduce((total, item) => total + item.count, 0),
        failedCount: paymentStatusCounts.find((item) => item.status === 'failed')?.count || 0,
        paymentStatuses: paymentStatusCounts,
        trend: trend.rows.map((row) => ({
          period: row.period,
          netEarnings: amount(row.net_earnings),
          refunded: amount(row.refunded_amount),
        })),
        byService: services.rows.map((row) => ({
          service: row.service,
          amount: amount(row.net_earnings),
        })),
        byEvent: events.rows.map((row) => ({
          event: row.event,
          amount: amount(row.net_earnings),
        })),
        byProduct: products.rows.map((row) => ({
          product: row.product,
          amount: amount(row.net_earnings),
        })),
        payoutsConfigured: false,
        feesRecorded: false,
      },
    });
  }));

  router.get('/transactions/:id', asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Transaction ID is invalid.' });
    const result = await database.query(
      `SELECT p.id, p.booking_id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference,
              p.status, p.created_at, COALESCE(s.title, b.service_description, poi.product_name_snapshot) AS service,
              e.title AS event, u.full_name AS customer,
              COALESCE(refunds.refunded, 0)::numeric AS refunded
       ${paymentOwnerJoins()}
       WHERE p.id = $1 AND vp.user_id = $2`,
      [id.data, req.user.id],
    );
    const payment = result.rows[0];
    if (!payment) return res.status(404).json({ error: 'Transaction not found.' });
    const [refunds, history] = await Promise.all([
      database.query(
        `SELECT id, amount, COALESCE(NULLIF(BTRIM(currency), ''), 'ETB') AS currency,
                status, created_at, decided_at, processed_at
         FROM refund_requests WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [id.data],
      ),
      database.query(
        `SELECT action, from_status, to_status, created_at
         FROM payment_history WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [id.data],
      ),
    ]);
    return res.json({
      success: true,
      data: {
        id: Number(payment.id),
        bookingId: payment.booking_id === null ? null : Number(payment.booking_id),
        productOrderId: payment.order_id === null ? null : Number(payment.order_id),
        reference: payment.provider_reference || `TRX-${payment.id}`,
        bookingReference: payment.booking_id
          ? `BK-${String(payment.booking_id).padStart(6, '0')}`
          : `PO-${payment.order_id}`,
        event: payment.event,
        service: payment.service,
        customer: payment.customer,
        amount: amount(payment.amount),
        refunded: amount(payment.refunded),
        currency: String(payment.currency || 'ETB').trim().toUpperCase(),
        method: payment.provider || '',
        status: payment.status,
        date: payment.created_at,
        refunds: refunds.rows.map((row) => ({
          id: Number(row.id),
          amount: amount(row.amount),
          currency: row.currency,
          status: row.status,
          createdAt: row.created_at,
          decidedAt: row.decided_at,
          processedAt: row.processed_at,
        })),
        history: history.rows.map((row) => ({
          action: row.action,
          fromStatus: row.from_status,
          toStatus: row.to_status,
          createdAt: row.created_at,
        })),
      },
    });
  }));

  router.get('/refunds', asyncHandler(async (req, res) => {
    const parsed = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      status: z.enum(['all', 'pending', 'processing', 'succeeded', 'failed', 'rejected']).default('all'),
      page: z.coerce.number().int().min(1).max(10000).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(10),
    }).strict().safeParse(req.query);
    if (!parsed.success || !validDateRange(parsed.data.from, parsed.data.to)) {
      return res.status(400).json({ error: 'Refund filters are invalid.' });
    }

    const { from, to, status, page, pageSize } = parsed.data;
    const values = [req.user.id, from, to];
    const conditions = [
      'vp.user_id = $1',
      'r.created_at >= $2::date',
      "r.created_at < ($3::date + INTERVAL '1 day')",
    ];
    if (status !== 'all') {
      values.push(status);
      conditions.push(`r.status = $${values.length}`);
    }
    const where = conditions.join(' AND ');
    const joins = `FROM refund_requests r
       JOIN payments p ON p.id = r.payment_id
       LEFT JOIN bookings b ON b.id = p.booking_id
       LEFT JOIN events e ON e.id = b.event_id
       LEFT JOIN product_orders po ON po.id = p.order_id
       JOIN vendor_profiles vp ON vp.id = COALESCE(b.vendor_id, po.vendor_id)
       LEFT JOIN services s ON s.id = b.service_id
       LEFT JOIN product_order_items poi ON poi.order_id = po.id`;
    const countResult = await database.query(
      `SELECT COUNT(*)::int AS total ${joins} WHERE ${where}`,
      values,
    );
    const total = Number(countResult.rows[0]?.total || 0);
    const rows = await database.query(
      `SELECT r.id, r.payment_id, r.amount, r.currency, r.status, r.created_at,
              r.decided_at, r.processed_at, p.provider_reference, p.provider,
              b.id AS booking_id, po.id AS order_id, e.title AS event,
              COALESCE(s.title, b.service_description, poi.product_name_snapshot) AS service
       ${joins}
       WHERE ${where}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, (page - 1) * pageSize],
    );
    return res.json({
      success: true,
      data: rows.rows.map((row) => ({
        id: Number(row.id),
        paymentId: Number(row.payment_id),
        paymentReference: row.provider_reference || `TRX-${row.payment_id}`,
        method: row.provider || '',
        bookingReference: row.booking_id
          ? `BK-${String(row.booking_id).padStart(6, '0')}`
          : `PO-${row.order_id}`,
        event: row.event,
        service: row.service,
        amount: amount(row.amount),
        currency: String(row.currency || 'ETB').trim().toUpperCase(),
        status: row.status,
        createdAt: row.created_at,
        decidedAt: row.decided_at,
        processedAt: row.processed_at,
      })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  }));

  router.get('/transactions', asyncHandler(async (req, res) => {
    const parsed = transactionsQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Transaction filters are invalid.' });
    const { from, to, currency, status, method, search, page, pageSize } = parsed.data;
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
    if (method) conditions.push(`COALESCE(NULLIF(BTRIM(p.provider), ''), 'Unknown') = ${bind(method)}`);
    if (search) {
      const parameter = bind(`%${search}%`);
      conditions.push(`(
        COALESCE(p.provider_reference, '') ILIKE ${parameter}
        OR ('BK-' || LPAD(b.id::text, 6, '0')) ILIKE ${parameter}
        OR ('PO-' || po.id::text) ILIKE ${parameter}
        OR e.title ILIKE ${parameter}
        OR COALESCE(s.title, b.service_description, poi.product_name_snapshot) ILIKE ${parameter}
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
      `SELECT p.id, p.booking_id, p.order_id, p.amount, p.currency, p.provider, p.provider_reference,
              p.status, p.created_at, b.service_description,
              COALESCE(s.title, b.service_description, poi.product_name_snapshot) AS service_name,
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
        bookingId: row.booking_id === null ? null : Number(row.booking_id),
        productOrderId: row.order_id === null ? null : Number(row.order_id),
        reference: row.provider_reference || `TRX-${row.id}`,
        bookingReference: row.booking_id
          ? `BK-${String(row.booking_id).padStart(6, '0')}`
          : `PO-${row.order_id}`,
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

  router.get('/transfers', asyncHandler(async (req, res) => {
    const parsed = z.object({
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      currency: z.string().trim().length(3).regex(/^[A-Za-z]{3}$/).transform((value) => value.toUpperCase()).optional(),
      status: z.enum(['all', 'pending', 'completed', 'rejected', 'failed', 'cancelled']).default('all'),
      page: z.coerce.number().int().min(1).max(10000).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(10),
    }).strict().safeParse(req.query);
    if (!parsed.success || !validDateRange(parsed.data.from, parsed.data.to)) {
      return res.status(400).json({ error: 'Transfer filters are invalid.' });
    }

    const { from, to, currency, status, page, pageSize } = parsed.data;
    const values = [req.user.id, from, to, currency || null];
    const conditions = [
      '(t.sender_user_id = $1 OR t.receiver_user_id = $1)',
      't.created_at >= $2::date AND t.created_at < ($3::date + INTERVAL \'1 day\')',
      '($4::char(3) IS NULL OR t.currency = $4)',
    ];
    if (status !== 'all') {
      values.push(status);
      conditions.push(`t.status = $${values.length}`);
    }
    const where = conditions.join(' AND ');
    const [countResult, rows, summary] = await Promise.all([
      database.query(`SELECT COUNT(*)::int AS total FROM bank_transfers t WHERE ${where}`, values),
      database.query(
        `SELECT t.id, t.from_account, t.to_account, t.sender_name, t.receiver_name,
                t.amount, t.currency, t.reference, t.status, t.decision_reason,
                t.created_at, t.decided_at
         FROM bank_transfers t WHERE ${where}
         ORDER BY t.created_at DESC, t.id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, (page - 1) * pageSize],
      ),
      database.query(
        `SELECT
           COALESCE(SUM(amount) FILTER (WHERE receiver_user_id = $1 AND status = 'completed'), 0) AS total_received,
           COALESCE(SUM(amount) FILTER (WHERE sender_user_id = $1 AND status = 'completed'), 0) AS total_sent,
           COALESCE(SUM(amount) FILTER (WHERE receiver_user_id = $1 AND status = 'pending'), 0) AS total_pending,
           COUNT(*) FILTER (WHERE receiver_user_id = $1 AND status = 'completed')::int AS completed_count,
           COUNT(*) FILTER (WHERE receiver_user_id = $1 AND status IN ('failed', 'rejected', 'cancelled'))::int AS failed_count,
           (SELECT COALESCE(SUM(amount), 0) FROM bank_transfers
             WHERE receiver_user_id = $1 AND status = 'completed' AND ($4::char(3) IS NULL OR currency = $4))
           - (SELECT COALESCE(SUM(amount), 0) FROM bank_transfers
             WHERE sender_user_id = $1 AND status = 'completed' AND ($4::char(3) IS NULL OR currency = $4)) AS balance
         FROM bank_transfers
         WHERE (sender_user_id = $1 OR receiver_user_id = $1)
           AND created_at >= $2::date AND created_at < ($3::date + INTERVAL '1 day')
           AND ($4::char(3) IS NULL OR currency = $4)`,
        [req.user.id, from, to, currency || null],
      ),
    ]);
    const total = Number(countResult.rows[0]?.total || 0);

    return res.json({
      success: true,
      data: rows.rows.map((row) => ({
        id: Number(row.id),
        fromAccount: row.from_account,
        toAccount: row.to_account,
        sender: row.sender_name,
        receiver: row.receiver_name,
        reference: row.reference,
        amount: amount(row.amount),
        currency: String(row.currency || 'ETB').trim().toUpperCase(),
        status: row.status,
        date: row.created_at,
        decisionReason: row.decision_reason,
      })),
      summary: {
        totalReceived: amount(summary.rows[0]?.total_received),
        totalTransferred: amount(summary.rows[0]?.total_sent),
        totalPending: amount(summary.rows[0]?.total_pending),
        completedCount: Number(summary.rows[0]?.completed_count || 0),
        failedCount: Number(summary.rows[0]?.failed_count || 0),
        currentBalance: amount(summary.rows[0]?.balance),
      },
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
