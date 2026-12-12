import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformRole } from '../middleware/requirePlatformUser.js';
import {
  createPostgresRefundRequest,
  isSafePostgresFinancialNote,
  processVerifiedPostgresProviderEvent,
  toCents,
} from '../lib/postgresPaymentManagement.js';

function httpError(status, message) {
  return Object.assign(new Error(message), { status, expose: true });
}

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

function fromCents(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function formatPhoneNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  const local = digits.startsWith('251') ? `0${digits.slice(3)}` : digits.length === 9 ? `0${digits}` : digits;
  return /^0[79]\d{8}$/.test(local) ? local : undefined;
}

function amount(value) {
  return Number(value || 0);
}

function frontendReturnUrl(transactionReference) {
  const configured = String(process.env.PAYMENT_RETURN_URL || '').trim();
  const frontend = String(process.env.FRONTEND_URL || process.env.WEB_ORIGIN || '').split(',')[0].trim();
  let url;
  try {
    url = new URL(configured || '/customer/dashboard?view=payments', frontend);
  } catch {
    throw httpError(503, 'Payment return URL is not configured.');
  }
  if (url.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && url.hostname === 'localhost')) {
    throw httpError(503, 'Payment return URL must use HTTPS.');
  }
  url.searchParams.set('view', 'payments');
  url.searchParams.set('paymentReference', transactionReference);
  return url.toString();
}

function samePayment(existing, { bookingId, requesterId, provider, amountCents }) {
  return Number(existing.booking_id) === Number(bookingId)
    && Number(existing.requester_id) === Number(requesterId)
    && String(existing.provider).toLowerCase() === provider
    && (amountCents === null || toCents(existing.amount) === amountCents);
}

async function findExistingPayment(transaction, idempotencyKey) {
  const result = await transaction.query(
    `SELECT p.id, p.booking_id, p.amount, p.currency, p.provider, p.provider_reference,
            p.status, p.checkout_url, e.organizer_id AS requester_id
     FROM payments p
     JOIN bookings b ON b.id = p.booking_id
     JOIN events e ON e.id = b.event_id
     WHERE p.idempotency_key = $1 FOR UPDATE OF p`,
    [idempotencyKey],
  );
  return result.rows[0] || null;
}

async function insertPaymentHistory(transaction, paymentId, actorId, action, toStatus, details = {}) {
  await transaction.query(
    `INSERT INTO payment_history
       (payment_id, actor_id, action, to_status, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [paymentId, actorId, action, toStatus, JSON.stringify(details)],
  );
}

export function createPostgresCustomerPaymentsRouter({
  database,
  paymentProviders = {},
} = {}) {
  const router = Router();
  const requireCustomer = requirePlatformRole('customer');
  const initiateLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
  });
  const verifyLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
  });

  router.get('/payments/summary', requireCustomer, asyncHandler(async (req, res) => {
    const settingResult = await database.query(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'",
    );
    const configuredCurrency = String(settingResult.rows[0]?.setting_value || 'ETB').trim().toUpperCase();
    const currency = /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'ETB';
    const [paymentTotals, bookingsResult, methodSupport] = await Promise.all([
      database.query(
        `SELECT COALESCE(SUM(p.amount), 0) AS total_paid,
                COALESCE(SUM(refunds.refunded), 0) AS total_refunded
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         JOIN events e ON e.id = b.event_id
         LEFT JOIN LATERAL (
           SELECT SUM(r.amount) AS refunded
           FROM refund_requests r
           WHERE r.payment_id = p.id AND r.status = 'succeeded'
         ) refunds ON TRUE
         WHERE e.organizer_id = $1
           AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $2)) = $2
           AND p.status IN ('paid', 'partially_refunded', 'refunded')`,
        [req.platformUser.id, currency],
      ),
      database.query(
        `SELECT b.id, b.quoted_amount, b.currency,
                COALESCE(b.scheduled_date, e.start_date) AS due_date,
                e.title AS event_title, b.service_description,
                vp.business_name AS provider_name,
                COALESCE(totals.settled_amount, 0) AS settled_amount,
                COALESCE(totals.reserved_amount, 0) AS reserved_amount,
                totals.checkout_url
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         LEFT JOIN (
           SELECT p.booking_id,
                  SUM(CASE WHEN p.status IN ('paid', 'partially_refunded', 'refunded')
                    THEN p.amount - COALESCE(refunds.refunded, 0) ELSE 0 END) AS settled_amount,
                  SUM(CASE WHEN p.status IN ('pending', 'authorized') THEN p.amount ELSE 0 END) AS reserved_amount,
                  MAX(p.checkout_url) FILTER (WHERE p.status IN ('pending', 'authorized')) AS checkout_url
           FROM payments p
           LEFT JOIN LATERAL (
             SELECT SUM(r.amount) AS refunded
             FROM refund_requests r
             WHERE r.payment_id = p.id AND r.status = 'succeeded'
           ) refunds ON TRUE
           GROUP BY p.booking_id
         ) totals ON totals.booking_id = b.id
         WHERE e.organizer_id = $1 AND b.status IN ('accepted', 'confirmed')
           AND UPPER(COALESCE(NULLIF(BTRIM(b.currency), ''), $2)) = $2
         ORDER BY COALESCE(b.scheduled_date, e.start_date), b.id`,
        [req.platformUser.id, currency],
      ),
      Promise.resolve(Object.values(paymentProviders).some((provider) => (
        typeof provider?.listPaymentMethods === 'function'
        && typeof provider?.createPaymentMethod === 'function'
        && typeof provider?.setDefaultPaymentMethod === 'function'
        && typeof provider?.deletePaymentMethod === 'function'
      ))),
    ]);
    const pendingPayments = bookingsResult.rows.flatMap((row) => {
      const bookingCents = toCents(row.quoted_amount);
      const settledCents = toCents(row.settled_amount);
      const reservedCents = toCents(row.reserved_amount);
      if (bookingCents === null || settledCents === null || reservedCents === null) return [];
      const amountDueCents = Math.max(bookingCents - settledCents, 0);
      const amountPayableCents = Math.max(amountDueCents - reservedCents, 0);
      if (amountDueCents <= 0) return [];
      return [{
        bookingId: Number(row.id),
        reference: `BK-${String(row.id).padStart(6, '0')}`,
        event: row.event_title,
        service: row.service_description,
        provider: row.provider_name,
        amount: Number(fromCents(amountDueCents)),
        amountPayable: Number(fromCents(amountPayableCents)),
        reservedAmount: Number(fromCents(reservedCents)),
        currency: String(row.currency || currency).trim().toUpperCase(),
        dueDate: row.due_date,
        checkoutUrl: row.checkout_url || null,
        canPay: amountPayableCents > 0 && String(row.currency || currency).trim().toUpperCase() === 'ETB',
      }];
    });
    const summary = paymentTotals.rows[0] || {};
    return res.json({
      success: true,
      data: {
        currency,
        totalPaid: Number(summary.total_paid || 0),
        pendingAmount: pendingPayments.reduce((total, payment) => total + Math.round(payment.amount * 100), 0) / 100,
        refunded: Number(summary.total_refunded || 0),
        nextDueDate: pendingPayments[0]?.dueDate || null,
        pendingPayments,
        paymentMethodsConfigured: methodSupport,
      },
    });
  }));

  router.get('/payments', requireCustomer, asyncHandler(async (req, res) => {
    const query = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(10),
      status: z.enum(['all', 'paid', 'pending', 'failed', 'refunded']).default('all'),
      dateFrom: dateOnlySchema.optional(),
      dateTo: dateOnlySchema.optional(),
      method: z.string().trim().max(80).optional(),
      search: z.string().trim().max(120).optional(),
    }).strict().safeParse(req.query);
    if (!query.success || (query.data.dateFrom && query.data.dateTo && query.data.dateFrom > query.data.dateTo)) {
      throw httpError(400, 'Payment filters are invalid.');
    }
    const values = [req.platformUser.id];
    const clauses = ['e.organizer_id = $1'];
    const statusGroups = {
      paid: ['paid'],
      pending: ['pending', 'authorized', 'refund_pending'],
      failed: ['failed', 'cancelled'],
      refunded: ['partially_refunded', 'refunded'],
    };
    if (query.data.status !== 'all') {
      values.push(statusGroups[query.data.status]);
      clauses.push(`p.status = ANY($${values.length}::varchar[])`);
    }
    if (query.data.dateFrom) {
      values.push(query.data.dateFrom);
      clauses.push(`p.created_at >= $${values.length}::date`);
    }
    if (query.data.dateTo) {
      values.push(query.data.dateTo);
      clauses.push(`p.created_at < ($${values.length}::date + INTERVAL '1 day')`);
    }
    if (query.data.method) {
      values.push(`%${query.data.method}%`);
      clauses.push(`COALESCE(NULLIF(BTRIM(p.payment_method), ''), p.provider, '') ILIKE $${values.length}`);
    }
    if (query.data.search) {
      values.push(`%${query.data.search}%`);
      clauses.push(`COALESCE(p.provider_reference, '') ILIKE $${values.length}`);
    }
    const where = clauses.join(' AND ');
    const countResult = await database.query(
      `SELECT COUNT(*)::int AS total
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE ${where}`,
      values,
    );
    const total = Number(countResult.rows[0]?.total || 0);
    const listValues = [...values, query.data.limit, (query.data.page - 1) * query.data.limit];
    const result = await database.query(
      `SELECT p.id, p.booking_id, p.amount,
              COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB') AS currency,
              p.provider, p.provider_reference, p.payment_method, p.status, p.created_at,
              b.service_description, COALESCE(b.scheduled_date, e.start_date) AS due_date,
              e.title AS event_title
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE ${where}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
      listValues,
    );
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        bookingId: Number(row.booking_id),
        reference: row.provider_reference || `PAY-${String(row.id).padStart(6, '0')}`,
        bookingReference: `BK-${String(row.booking_id).padStart(6, '0')}`,
        method: row.payment_method || row.provider || '—',
        status: row.status,
        amount: Number(row.amount),
        currency: String(row.currency).trim(),
        service: row.service_description,
        event: row.event_title,
        date: row.created_at,
        dueDate: row.due_date,
      })),
      pagination: {
        page: query.data.page,
        limit: query.data.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / query.data.limit)),
      },
    });
  }));

  router.get('/payments/:id/receipt', requireCustomer, asyncHandler(async (req, res) => {
    const paymentId = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!paymentId.success) throw httpError(400, 'Payment ID is invalid.');
    const result = await database.query(
      `SELECT p.id, p.booking_id, p.amount,
              COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB') AS currency,
              p.provider, p.provider_reference, p.payment_method, p.status, p.created_at,
              b.service_description, COALESCE(b.scheduled_date, e.start_date) AS event_date,
              e.title AS event_title
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE p.id = $1 AND e.organizer_id = $2`,
      [paymentId.data, req.platformUser.id],
    );
    const row = result.rows[0];
    if (!row) throw httpError(404, 'Payment not found.');
    if (!['paid', 'partially_refunded', 'refunded'].includes(row.status)) {
      throw httpError(409, 'A receipt is available after the payment is confirmed.');
    }
    return res.json({
      success: true,
      data: {
        receipt: {
          receiptNumber: `REC-${String(row.id).padStart(8, '0')}`,
          transactionId: row.provider_reference || `PAY-${String(row.id).padStart(6, '0')}`,
          bookingReference: `BK-${String(row.booking_id).padStart(6, '0')}`,
          event: row.event_title,
          service: row.service_description,
          eventDate: row.event_date,
          date: row.created_at,
          method: row.payment_method || row.provider || '—',
          amount: Number(row.amount),
          currency: String(row.currency).trim().toUpperCase(),
          status: row.status,
        },
      },
    });
  }));

  router.get('/payments/:id', requireCustomer, asyncHandler(async (req, res) => {
    const paymentId = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!paymentId.success) throw httpError(400, 'Payment ID is invalid.');
    const result = await database.query(
      `SELECT p.id, p.booking_id, p.amount,
              COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB') AS currency,
              p.provider, p.provider_reference, p.status, p.created_at,
              b.service_description, e.title AS event_title
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE p.id = $1 AND e.organizer_id = $2`,
      [paymentId.data, req.platformUser.id],
    );
    const row = result.rows[0];
    if (!row) throw httpError(404, 'Payment not found.');
    const [refunds, history] = await Promise.all([
      database.query(
        `SELECT id, amount, currency, reason, status, decision_reason, created_at, decided_at, processed_at
         FROM refund_requests WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [paymentId.data],
      ),
      database.query(
        `SELECT id, refund_id, action, from_status, to_status, created_at
         FROM payment_history WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [paymentId.data],
      ),
    ]);
    return res.json({
      success: true,
      data: {
        payment: {
          id: Number(row.id),
          bookingId: Number(row.booking_id),
          reference: row.provider_reference || `PAY-${String(row.id).padStart(6, '0')}`,
          provider: row.provider || null,
          status: row.status,
          amount: Number(row.amount),
          currency: String(row.currency).trim(),
          service: row.service_description,
          event: row.event_title,
          date: row.created_at,
        },
        refunds: refunds.rows.map((refund) => ({
          ...refund,
          id: Number(refund.id),
          amount: Number(refund.amount),
        })),
        history: history.rows.map((entry) => ({
          ...entry,
          id: Number(entry.id),
          refund_id: entry.refund_id === null ? null : Number(entry.refund_id),
        })),
      },
    });
  }));

  router.get('/refunds', requireCustomer, asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT r.id, r.payment_id, r.amount, r.currency, r.reason, r.status,
              r.decision_reason, r.created_at, r.decided_at, p.provider_reference
       FROM refund_requests r JOIN payments p ON p.id = r.payment_id
       JOIN bookings b ON b.id = p.booking_id JOIN events e ON e.id = b.event_id
       WHERE e.organizer_id = $1 ORDER BY r.created_at DESC, r.id DESC`,
      [req.platformUser.id],
    );
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        paymentId: Number(row.payment_id),
        reference: row.provider_reference || null,
        amount: Number(row.amount),
        currency: String(row.currency).trim(),
        reason: row.reason,
        status: row.status,
        decisionReason: row.decision_reason || null,
        createdAt: row.created_at,
        decidedAt: row.decided_at,
      })),
    });
  }));

  router.post('/payments/:id/refunds', requireCustomer, asyncHandler(async (req, res) => {
    const paymentId = z.coerce.number().int().positive().safeParse(req.params.id);
    const input = z.object({
      amount: z.union([z.string().trim().max(13), z.number().finite()]),
      reason: z.string().trim().min(5).max(500)
        .refine(isSafePostgresFinancialNote, 'Do not include card data or payment credentials.'),
      idempotencyKey: z.string().uuid(),
    }).strict().safeParse(req.body || {});
    if (!paymentId.success || !input.success) {
      throw httpError(400, 'A valid payment ID, refund amount, reason, and idempotency key are required.');
    }
    const refund = await createPostgresRefundRequest(database, {
      paymentId: paymentId.data,
      requesterId: req.platformUser.id,
      ...input.data,
      ip: req.ip,
    });
    return res.status(refund.duplicate ? 200 : 201).json({ success: true, data: refund });
  }));

  router.get('/payment-providers', requireCustomer, asyncHandler(async (_req, res) => {
    return res.json({
      success: true,
      data: Object.entries(paymentProviders)
        .filter(([, provider]) => typeof provider?.initiatePayment === 'function'
          && typeof provider.verifyPayment === 'function'
          && typeof provider.verifyWebhook === 'function')
        .map(([name, provider]) => ({
          id: name,
          name,
          supportsSavedMethods: typeof provider.listPaymentMethods === 'function'
            && typeof provider.createPaymentMethod === 'function'
            && typeof provider.setDefaultPaymentMethod === 'function'
            && typeof provider.deletePaymentMethod === 'function',
        }))
        .sort((left, right) => left.name.localeCompare(right.name)),
    });
  }));

  router.get('/financial-summary', requireCustomer, asyncHandler(async (req, res) => {
    const settingResult = await database.query(
      "SELECT setting_value FROM system_settings WHERE setting_key = 'platform_currency'",
    );
    const configuredCurrency = String(settingResult.rows[0]?.setting_value || 'ETB').trim().toUpperCase();
    const currency = /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'ETB';
    const summary = await database.query(
      `SELECT COALESCE(SUM(p.amount), 0) AS total_paid,
              COALESCE(SUM(refunds.refunded), 0) AS total_refunded
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       LEFT JOIN LATERAL (
         SELECT SUM(r.amount) AS refunded
         FROM refund_requests r
         WHERE r.payment_id = p.id AND r.status = 'succeeded'
       ) refunds ON TRUE
       WHERE e.organizer_id = $1
         AND UPPER(COALESCE(NULLIF(BTRIM(p.currency), ''), $2)) = $2
         AND p.status IN ('paid', 'partially_refunded', 'refunded')`,
      [req.platformUser.id, currency],
    );
    const [[totalRow]] = summary;
    return res.json({
      success: true,
      data: {
        currency,
        totalPaid: amount(totalRow?.total_paid || 0),
        totalRefunded: amount(totalRow?.total_refunded || 0),
        currentBalance: amount(totalRow?.total_paid || 0) - amount(totalRow?.total_refunded || 0),
      },
    });
  }));

  router.get('/notifications', requireCustomer, asyncHandler(async (req, res) => {
    const notifications = await database.query(
      `SELECT id, notification_type, title, message, created_at, read_at, status
       FROM notifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [req.platformUser.id],
    );
    return res.json({
      success: true,
      data: notifications.rows.map((row) => ({
        id: Number(row.id),
        type: row.notification_type,
        title: row.title,
        message: row.message,
        createdAt: row.created_at,
        read: Boolean(row.read_at) || row.status === 'read',
      })),
    });
  }));

  router.post('/notifications/:id/read', requireCustomer, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) throw httpError(400, 'Notification ID is invalid.');
    const updated = await database.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP), status = 'read'
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [id.data, req.platformUser.id],
    );
    if (!updated.rowCount) throw httpError(404, 'Notification not found.');
    return res.json({ success: true, data: { id: id.data, read: true } });
  }));

  router.post(['/bookings/:bookingId/payments', '/payments/:bookingId/pay'], requireCustomer, initiateLimiter,
    asyncHandler(async (req, res) => {
      const bookingId = z.coerce.number().int().positive().safeParse(req.params.bookingId);
      const input = z.object({
        amount: z.union([z.string().trim().max(13), z.number().finite()]).optional(),
        provider: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
        idempotencyKey: z.string().uuid(),
      }).strict().safeParse(req.body || {});
      if (!bookingId.success || !input.success || (input.success && input.data.amount === undefined
        && !req.path.startsWith('/payments/'))) {
        throw httpError(400, 'A valid booking, payment amount, provider, and idempotency key are required.');
      }
      const providerName = input.data.provider.toLowerCase();
      const provider = paymentProviders[providerName];
      if (!provider || provider.name.toLowerCase() !== providerName
        || typeof provider.initiatePayment !== 'function') {
        throw httpError(503, 'The selected payment provider is not configured.');
      }
      let amountCents = input.data.amount === undefined ? null : toCents(input.data.amount);
      if (input.data.amount !== undefined && (amountCents === null || amountCents <= 0)) {
        throw httpError(400, 'Payment amount must be positive with no more than two decimal places.');
      }
      const newTransactionReference = `EH-${randomUUID()}`;

      const initiated = await database.inTransaction(async (transaction) => {
        let existing = await findExistingPayment(transaction, input.data.idempotencyKey);
        if (existing) {
          if (!samePayment(existing, {
            bookingId: bookingId.data,
            requesterId: req.platformUser.id,
            provider: providerName,
            amountCents,
          })) throw httpError(409, 'This idempotency key was already used for a different payment.');
          return { existing: true, payment: existing };
        }

        const bookingResult = await transaction.query(
          `SELECT b.id, b.status, b.quoted_amount, BTRIM(COALESCE(b.currency, 'ETB')) AS currency,
                  e.organizer_id, e.title AS event_title, u.full_name, u.email, u.phone,
                  vp.business_name AS vendor_name
           FROM bookings b
           JOIN events e ON e.id = b.event_id
           JOIN users u ON u.id = e.organizer_id
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           WHERE b.id = $1 AND e.organizer_id = $2
           FOR UPDATE OF b`,
          [bookingId.data, req.platformUser.id],
        );
        const booking = bookingResult.rows[0];
        if (!booking) throw httpError(404, 'Booking not found.');

        existing = await findExistingPayment(transaction, input.data.idempotencyKey);
        if (existing) {
          if (!samePayment(existing, {
            bookingId: bookingId.data,
            requesterId: req.platformUser.id,
            provider: providerName,
            amountCents,
          })) throw httpError(409, 'This idempotency key was already used for a different payment.');
          return { existing: true, payment: existing };
        }

        if (!['accepted', 'confirmed'].includes(booking.status)) {
          throw httpError(409, 'Only accepted bookings can be paid.');
        }
        const bookingCents = toCents(booking.quoted_amount);
        if (bookingCents === null || bookingCents <= 0 || booking.currency.trim().toUpperCase() !== 'ETB') {
          throw httpError(409, 'The booking amount or currency is not eligible for online payment.');
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(booking.email || ''))) {
          throw httpError(409, 'A valid customer email address is required by the payment provider.');
        }

        const totals = await transaction.query(
          `SELECT
             COALESCE(SUM(CASE WHEN p.status IN ('paid', 'partially_refunded')
               THEN p.amount - COALESCE(r.refunded, 0) ELSE 0 END), 0) AS settled,
             COALESCE(SUM(CASE WHEN p.status IN ('pending', 'authorized')
               THEN p.amount ELSE 0 END), 0) AS reserved
           FROM payments p
           LEFT JOIN LATERAL (
             SELECT SUM(amount) AS refunded FROM refund_requests
             WHERE payment_id = p.id AND status = 'succeeded'
           ) r ON TRUE
           WHERE p.booking_id = $1`,
          [booking.id],
        );
        const settledCents = toCents(totals.rows[0]?.settled);
        const reservedCents = toCents(totals.rows[0]?.reserved);
        if (settledCents === null || reservedCents === null) {
          throw httpError(409, 'The booking payment balance could not be verified.');
        }
        if (amountCents === null) amountCents = bookingCents - settledCents - reservedCents;
        if (amountCents <= 0 || settledCents + reservedCents + amountCents > bookingCents) {
          throw httpError(409, 'Payment exceeds the booking balance after successful and pending payments.');
        }

        const returnUrl = frontendReturnUrl(newTransactionReference);
        const created = await transaction.query(
          `INSERT INTO payments
             (booking_id, amount, currency, provider, provider_reference, status,
              payment_method, idempotency_key)
           VALUES ($1, $2, 'ETB', $3, $4, 'pending', $3, $5)
           RETURNING id, booking_id, amount, currency, provider, provider_reference, status, checkout_url`,
          [booking.id, fromCents(amountCents), providerName, newTransactionReference, input.data.idempotencyKey],
        );
        const payment = created.rows[0];
        payment.requester_id = booking.organizer_id;
        await insertPaymentHistory(transaction, payment.id, req.platformUser.id,
          'payment.initiated', 'pending', {
            provider: providerName,
            amount: fromCents(amountCents),
            currency: 'ETB',
          });
        await transaction.query(
          `INSERT INTO audit_logs
             (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
           VALUES ($1, 'payment.initiated', 'payment', $2, $3::jsonb, $4, $5)`,
          [req.platformUser.id, String(payment.id), JSON.stringify({
            bookingId: Number(booking.id),
            amount: fromCents(amountCents),
            currency: 'ETB',
            provider: providerName,
          }), req.ip || null, req.requestId || null],
        );
        return {
          existing: false,
          payment,
          booking: {
            eventTitle: booking.event_title,
            vendorName: booking.vendor_name,
            fullName: booking.full_name,
            email: booking.email,
            phone: booking.phone,
          },
          returnUrl,
        };
      });

      if (initiated.existing) {
        if (initiated.payment.checkout_url) {
          return res.json({
            success: true,
            data: {
              id: Number(initiated.payment.id),
              status: initiated.payment.status,
              transactionReference: initiated.payment.provider_reference,
              checkoutUrl: initiated.payment.checkout_url,
              duplicate: true,
            },
          });
        }
        return res.status(202).json({
          success: true,
          data: {
            id: Number(initiated.payment.id),
            status: initiated.payment.status,
            transactionReference: initiated.payment.provider_reference,
            checkoutUrl: null,
            needsVerification: true,
            duplicate: true,
          },
        });
      }

      const nameParts = String(initiated.booking.fullName || '').trim().split(/\s+/).filter(Boolean);
      let providerResult;
      try {
        providerResult = await provider.initiatePayment({
          amount: fromCents(amountCents),
          currency: 'ETB',
          email: initiated.booking.email,
          firstName: nameParts[0] || 'EventHub',
          lastName: nameParts.slice(1).join(' ') || nameParts[0] || 'Customer',
          phoneNumber: formatPhoneNumber(initiated.booking.phone),
          transactionReference: initiated.payment.provider_reference,
          returnUrl: initiated.returnUrl,
          description: `${initiated.booking.eventTitle} - ${initiated.booking.vendorName}`,
          idempotencyKey: input.data.idempotencyKey,
        });
      } catch {
        await database.inTransaction((transaction) => insertPaymentHistory(
          transaction,
          initiated.payment.id,
          req.platformUser.id,
          'payment.initiation_unconfirmed',
          'pending',
          { provider: providerName },
        ));
        return res.status(502).json({
          error: 'The provider could not confirm checkout initiation. The payment remains pending; verify its status before trying again.',
          data: {
            id: Number(initiated.payment.id),
            status: 'pending',
            transactionReference: initiated.payment.provider_reference,
            needsVerification: true,
          },
        });
      }
      let checkoutUrl;
      try {
        checkoutUrl = new URL(providerResult?.checkoutUrl);
      } catch {
        throw httpError(502, 'The provider returned an invalid checkout URL. The payment remains pending for reconciliation.');
      }
      if (checkoutUrl.protocol !== 'https:') {
        throw httpError(502, 'The provider returned an insecure checkout URL. The payment remains pending for reconciliation.');
      }
      const saved = await database.inTransaction(async (transaction) => {
        const result = await transaction.query(
          `UPDATE payments SET checkout_url = $1
           WHERE id = $2 AND status = 'pending'
           RETURNING id, status, provider_reference`,
          [checkoutUrl.toString(), initiated.payment.id],
        );
        if (!result.rowCount) throw httpError(409, 'Payment state changed before checkout could be saved.');
        await insertPaymentHistory(transaction, initiated.payment.id, req.platformUser.id,
          'payment.checkout_created', 'pending', { provider: providerName });
        return result.rows[0];
      });
      return res.status(201).json({
        success: true,
        data: {
          id: Number(saved.id),
          status: saved.status,
          transactionReference: saved.provider_reference,
          checkoutUrl: checkoutUrl.toString(),
          duplicate: false,
        },
      });
    }));

  router.post('/payments/:id/verify', requireCustomer, verifyLimiter,
    asyncHandler(async (req, res) => {
      const paymentId = z.coerce.number().int().positive().safeParse(req.params.id);
      if (!paymentId.success) throw httpError(400, 'Payment ID is invalid.');
      const result = await database.query(
        `SELECT p.id, p.booking_id, p.amount, p.currency, p.provider, p.provider_reference, p.status,
                e.organizer_id
         FROM payments p JOIN bookings b ON b.id = p.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE p.id = $1 AND e.organizer_id = $2`,
        [paymentId.data, req.platformUser.id],
      );
      const payment = result.rows[0];
      if (!payment) throw httpError(404, 'Payment not found.');
      if (['paid', 'partially_refunded', 'refund_pending', 'failed', 'cancelled', 'refunded'].includes(payment.status)) {
        return res.json({ success: true, data: { id: Number(payment.id), status: payment.status } });
      }
      const provider = paymentProviders[String(payment.provider || '').toLowerCase()];
      if (!provider || typeof provider.verifyPayment !== 'function') {
        throw httpError(503, 'The payment provider is unavailable for transaction verification.');
      }

      let verified;
      try {
        verified = await provider.verifyPayment({ transactionReference: payment.provider_reference });
      } catch {
        throw httpError(502, 'The payment provider could not verify this transaction. Its status remains unchanged.');
      }
      const amountCents = toCents(verified?.amount);
      if (verified?.transactionReference !== payment.provider_reference
        || amountCents !== toCents(payment.amount)
        || String(verified?.currency || '').toUpperCase() !== String(payment.currency).trim().toUpperCase()) {
        throw httpError(409, 'Provider verification does not match the recorded payment.');
      }
      if (!verified.type) {
        return res.status(202).json({
          success: true,
          data: { id: Number(payment.id), status: payment.status, verificationPending: true },
        });
      }
      const processed = await processVerifiedPostgresProviderEvent(database, provider, verified);
      const current = await database.query('SELECT status FROM payments WHERE id = $1', [payment.id]);
      return res.json({
        success: true,
        data: {
          id: Number(payment.id),
          status: current.rows[0]?.status || payment.status,
          duplicate: processed.duplicate,
        },
      });
    }));

  return router;
}
