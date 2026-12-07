import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { loadSystemSettings } from '../lib/systemSettings.js';
import {
  checkBookingDateAvailability,
  lockBookingVendor,
  releaseBookingDate,
  reserveBookingDate,
} from '../lib/bookingAvailability.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const requestStatuses = ['requested', 'under_review', 'quoted'];
const confirmedStatuses = ['accepted', 'confirmed', 'in_progress'];
const activeStatuses = [...requestStatuses, ...confirmedStatuses];
const listQuerySchema = z.object({
  status: z.enum(['requests', 'confirmed', 'completed', 'cancelled']).default('requests'),
  search: z.string().trim().max(120).default(''),
  serviceId: z.preprocess((value) => value === '' || value === undefined ? undefined : value,
    z.coerce.number().int().positive().optional()),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal('')).default(''),
  paymentStatus: z.enum([
    '', 'paid', 'pending', 'authorized', 'failed', 'cancelled', 'refunded',
    'partially_refunded', 'refund_pending', 'unpaid',
  ]).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  sort: z.enum(['date', 'amount', 'created', 'customer']).default('date'),
  order: z.enum(['asc', 'desc']).default('asc'),
  calendarFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  calendarTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();
const bookingIdSchema = z.coerce.number().int().positive();
const rejectionSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();
const cancellationSchema = z.object({ reason: z.string().trim().min(5).max(500) }).strict();
const rescheduleSchema = z.object({
  scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  reason: z.string().trim().min(5).max(500),
}).strict();

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function rowsOf(result) {
  return result.rows;
}

function withRequiredTransaction(database, work) {
  if (typeof database.inTransaction !== 'function') {
    throw new TypeError('A transactional PostgreSQL database adapter is required.');
  }
  return database.inTransaction(work);
}

function dateForDatabase(value) {
  const [year, month, day, hour, minute] = value.split(/[-T:]/).map(Number);
  const localDate = new Date(year, month - 1, day, hour, minute);
  if (localDate.getFullYear() !== year || localDate.getMonth() !== month - 1
    || localDate.getDate() !== day || localDate.getHours() !== hour
    || localDate.getMinutes() !== minute || localDate <= new Date()) {
    return null;
  }
  return `${value.replace('T', ' ')}:00`;
}

function mapBooking(row) {
  return {
    id: Number(row.id),
    reference: `BK-${String(row.id).padStart(6, '0')}`,
    customer: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    service: row.service_title || row.service_description,
    serviceId: row.service_id == null ? null : Number(row.service_id),
    event: row.event_title,
    eventDate: row.scheduled_date || row.start_date,
    location: [row.venue, row.city].filter(Boolean).join(', '),
    amount: Number(row.quoted_amount || 0),
    currency: String(row.currency || 'ETB').trim(),
    paymentStatus: row.payment_status || 'unpaid',
    paymentAmount: Number(row.payment_amount || 0),
    paymentReference: row.provider_reference || null,
    paymentMethod: row.payment_method || row.payment_provider || null,
    status: row.status,
    notes: row.notes || '',
    reason: row.moderation_reason || '',
    createdAt: row.created_at,
  };
}

function providerScope(req, res, next) {
  req.user = req.platformUser;
  req.permissions = req.platformUser?.permissions || [];
  return requirePermission('bookings.view_own')(req, res, next);
}

async function getOwnedBooking(database, userId, bookingId, { lock = false } = {}) {
  return rowsOf(await database.query(
    `SELECT b.id, b.vendor_id, b.service_id, b.service_description, b.quoted_amount, b.currency,
            b.status, b.scheduled_date, b.moderation_reason, b.created_at,
            e.start_date, e.title AS event_title, e.city, e.venue, e.notes,
            e.organizer_id, u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
            vp.user_id AS vendor_user_id, vp.verification_status AS vendor_verification_status
     FROM bookings b
     JOIN vendor_profiles vp ON vp.id = b.vendor_id
     JOIN events e ON e.id = b.event_id
     JOIN users u ON u.id = e.organizer_id
     WHERE b.id = $1 AND vp.user_id = $2${lock ? ' FOR UPDATE OF b' : ''}`,
    [bookingId, userId],
  ))[0] || null;
}

async function notifyCustomer(database, req, booking, title, message, action) {
  const result = await database.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, 'booking', 'booking', $4, $5, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      booking.organizer_id,
      title,
      message,
      String(booking.id),
      `provider-booking:${booking.id}:${action}:${Date.now()}`,
    ],
  );
  if (result.rows[0]) {
    await database.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [result.rows[0].id, req.user.id, JSON.stringify({ source: 'booking', channel: 'in_app' })],
    );
  }
}

async function writeHistory(database, req, booking, action, toStatus, reason = '', details = {}) {
  await database.query(
    `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, reason, details)
     VALUES ($1, $2, $3, $4, $5, NULLIF($6, ''), $7::jsonb)`,
    [booking.id, req.user.id, action, booking.status, toStatus, reason, JSON.stringify(details)],
  );
}

async function updateStatus(database, req, booking, nextStatus, reason = '') {
  await database.query(
    `UPDATE bookings SET status = $1, scheduled_date = COALESCE(scheduled_date, $2),
       moderation_reason = NULLIF($3, '')
     WHERE id = $4 AND vendor_id = $5`,
    [nextStatus, booking.scheduled_date || booking.start_date, reason, booking.id, booking.vendor_id],
  );
  await writeHistory(database, req, booking, 'status_changed', nextStatus, reason);
  await notifyCustomer(
    database,
    req,
    booking,
    `Booking ${nextStatus.replaceAll('_', ' ')}`,
    `Your booking ${`BK-${String(booking.id).padStart(6, '0')}`} for ${booking.event_title} is now ${nextStatus.replaceAll('_', ' ')}.${reason ? ` Reason: ${reason}` : ''}`,
    `${booking.status}-${nextStatus}`,
  );
}

export function createPostgresProviderBookingsRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.use(providerScope);

  router.get('/', asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Booking filters are invalid.' });
    const filters = parsed.data;
    const statuses = {
      requests: requestStatuses,
      confirmed: confirmedStatuses,
      completed: ['completed'],
      cancelled: ['cancelled', 'rejected'],
    }[filters.status];
    const values = [req.user.id, statuses];
    const conditions = ['vp.user_id = $1', 'b.status = ANY($2::varchar[])'];
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (filters.search) {
      const search = bind(`%${filters.search}%`);
      conditions.push(`(
        ('BK-' || LPAD(b.id::text, 6, '0')) ILIKE ${search}
        OR u.full_name ILIKE ${search} OR u.email ILIKE ${search}
        OR COALESCE(s.title, b.service_description) ILIKE ${search}
      )`);
    }
    if (filters.serviceId) conditions.push(`b.service_id = ${bind(filters.serviceId)}`);
    if (filters.from) conditions.push(`COALESCE(b.scheduled_date, e.start_date) >= ${bind(filters.from)}::date`);
    if (filters.to) conditions.push(`COALESCE(b.scheduled_date, e.start_date) < (${bind(filters.to)}::date + INTERVAL '1 day')`);
    if (filters.paymentStatus) {
      const paymentStatus = filters.paymentStatus === 'unpaid' ? null : filters.paymentStatus;
      if (paymentStatus) conditions.push(`payment.status = ${bind(paymentStatus)}`);
      else conditions.push('payment.status IS NULL');
    }
    const where = conditions.join(' AND ');
    const sortColumn = {
      date: 'COALESCE(b.scheduled_date, e.start_date)',
      amount: 'b.quoted_amount',
      created: 'b.created_at',
      customer: 'u.full_name',
    }[filters.sort];
    const offset = (filters.page - 1) * filters.pageSize;
    const pageLimit = bind(filters.pageSize);
    const pageOffset = bind(offset);
    const calendarFrom = filters.calendarFrom || new Date().toISOString().slice(0, 10);
    const calendarTo = filters.calendarTo || new Date(Date.now() + 31 * 86400000).toISOString().slice(0, 10);
    const [statsResult, totalResult, bookingsResult, servicesResult, availabilityResult, calendarBookingsResult] =
      await Promise.all([
        database.query(
          `SELECT
             COUNT(*) FILTER (WHERE b.status = ANY($2::varchar[]))::integer AS new_requests,
             COUNT(*) FILTER (WHERE b.status = ANY($3::varchar[]))::integer AS confirmed,
             COUNT(*) FILTER (WHERE b.status = 'completed')::integer AS completed,
             COUNT(*) FILTER (WHERE b.status IN ('cancelled', 'rejected'))::integer AS cancelled
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           WHERE vp.user_id = $1`,
          [req.user.id, requestStatuses, confirmedStatuses],
        ),
        database.query(
          `SELECT COUNT(*)::integer AS total
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           JOIN users u ON u.id = e.organizer_id
           LEFT JOIN services s ON s.id = b.service_id
           LEFT JOIN LATERAL (
             SELECT p.status FROM payments p
             WHERE p.booking_id = b.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1
           ) payment ON TRUE
           WHERE ${where}`,
          values.slice(0, -2),
        ),
        database.query(
          `SELECT b.id, b.service_id, b.service_description, b.quoted_amount, b.currency,
                  b.status, b.scheduled_date, b.moderation_reason, b.created_at,
                  e.start_date, e.title AS event_title, e.city, e.venue, e.notes,
                  u.full_name AS customer_name,
                  (SELECT p.status FROM payments p WHERE p.booking_id = b.id
                   ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS payment_status,
                  COALESCE(s.title, b.service_description) AS service_title
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           JOIN users u ON u.id = e.organizer_id
           LEFT JOIN services s ON s.id = b.service_id
           LEFT JOIN LATERAL (
             SELECT p.status FROM payments p
             WHERE p.booking_id = b.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1
           ) payment ON TRUE
           WHERE ${where}
           ORDER BY ${sortColumn} ${filters.order.toUpperCase()}, b.id ${filters.order.toUpperCase()}
           LIMIT ${pageLimit} OFFSET ${pageOffset}`,
          values,
        ),
        database.query(
          `SELECT s.id, s.title FROM services s
           JOIN vendor_profiles vp ON vp.id = s.vendor_id
           WHERE vp.user_id = $1 ORDER BY s.title, s.id`,
          [req.user.id],
        ),
        database.query(
          `SELECT available_date, status, note FROM vendor_availability va
           JOIN vendor_profiles vp ON vp.id = va.vendor_id
           WHERE vp.user_id = $1 AND va.available_date BETWEEN $2::date AND $3::date
             AND va.status = 'blocked'
           ORDER BY va.available_date`,
          [req.user.id, calendarFrom, calendarTo],
        ),
        database.query(
          `SELECT b.id, COALESCE(b.scheduled_date::date, e.start_date::date) AS available_date,
                  e.title AS event_title, COALESCE(s.title, b.service_description) AS service_title,
                  b.status
           FROM bookings b
           JOIN vendor_profiles vp ON vp.id = b.vendor_id
           JOIN events e ON e.id = b.event_id
           LEFT JOIN services s ON s.id = b.service_id
           WHERE vp.user_id = $1 AND b.status = ANY($2::varchar[])
             AND COALESCE(b.scheduled_date::date, e.start_date::date)
                 BETWEEN $3::date AND $4::date
           ORDER BY available_date, b.id`,
          [req.user.id, confirmedStatuses, calendarFrom, calendarTo],
        ),
      ]);
    const schedule = new Map(availabilityResult.rows.map((row) => [String(row.available_date).slice(0, 10), {
      date: String(row.available_date).slice(0, 10),
      status: 'blocked',
      note: row.note || '',
    }]));
    for (const row of calendarBookingsResult.rows) {
      const date = String(row.available_date).slice(0, 10);
      const slot = schedule.get(date) || { date, status: 'booked', bookings: [] };
      slot.status = 'booked';
      slot.bookings.push({
        id: Number(row.id),
        reference: `BK-${String(row.id).padStart(6, '0')}`,
        event: row.event_title,
        service: row.service_title,
      });
      schedule.set(date, slot);
    }
    return res.json({
      success: true,
      data: {
        stats: Object.fromEntries(Object.entries(statsResult.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
        bookings: bookingsResult.rows.map(mapBooking),
        services: servicesResult.rows.map((row) => ({ id: Number(row.id), title: row.title })),
        calendar: [...schedule.values()].sort((left, right) => left.date.localeCompare(right.date)),
        pagination: {
          page: filters.page,
          pageSize: filters.pageSize,
          total: Number(totalResult.rows[0]?.total || 0),
          totalPages: Math.ceil(Number(totalResult.rows[0]?.total || 0) / filters.pageSize),
        },
      },
    });
  }));

  router.get('/:id', asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Booking ID is invalid.' });
    const booking = await getOwnedBooking(database, req.user.id, id.data);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    const [serviceResult, paymentResult, historyResult] = await Promise.all([
      database.query('SELECT title FROM services WHERE id = $1 AND vendor_id = $2', [booking.service_id, booking.vendor_id]),
      database.query(
        `SELECT id, amount, currency, provider, provider_reference, payment_method, status, created_at, verified_at
         FROM payments WHERE booking_id = $1 ORDER BY created_at DESC, id DESC`,
        [booking.id],
      ),
      database.query(
        `SELECT action, from_status, to_status, reason, details, created_at
         FROM booking_history WHERE booking_id = $1 ORDER BY created_at ASC, id ASC`,
        [booking.id],
      ),
    ]);
    const payment = paymentResult.rows[0] || null;
    const history = historyResult.rows;
    const acceptedAt = history.find((entry) => ['accepted', 'confirmed', 'in_progress', 'completed'].includes(entry.to_status))?.created_at || null;
    const completedAt = history.find((entry) => entry.to_status === 'completed')?.created_at || null;
    const paidAt = paymentResult.rows.find((entry) => ['paid', 'partially_refunded', 'refunded'].includes(entry.status))?.verified_at
      || paymentResult.rows.find((entry) => ['paid', 'partially_refunded', 'refunded'].includes(entry.status))?.created_at
      || null;
    return res.json({
      success: true,
      data: {
        ...mapBooking({
          ...booking,
          service_title: serviceResult.rows[0]?.title,
          payment_status: payment?.status,
          payment_amount: payment?.amount,
          provider_reference: payment?.provider_reference,
          payment_method: payment?.payment_method,
          payment_provider: payment?.provider,
        }),
        payment: payment ? {
          id: Number(payment.id),
          amount: Number(payment.amount),
          currency: String(payment.currency).trim(),
          provider: payment.provider || null,
          reference: payment.provider_reference || null,
          method: payment.payment_method || null,
          status: payment.status,
          createdAt: payment.created_at,
          paidAt,
        } : null,
        timeline: [
          { key: 'requested', label: 'Requested', completed: true, at: booking.created_at },
          { key: 'accepted', label: 'Accepted', completed: Boolean(acceptedAt), at: acceptedAt },
          { key: 'paid', label: 'Paid', completed: Boolean(paidAt), at: paidAt },
          { key: 'completed', label: 'Completed', completed: Boolean(completedAt), at: completedAt },
        ],
        history: history.map((entry) => ({
          action: entry.action,
          fromStatus: entry.from_status,
          toStatus: entry.to_status,
          reason: entry.reason || '',
          details: entry.details || {},
          createdAt: entry.created_at,
        })),
      },
    });
  }));

  router.post('/:id/accept', requirePermission('bookings.manage_status'), asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Booking ID is invalid.' });
    await withRequiredTransaction(database, async (tx) => {
      const booking = await getOwnedBooking(tx, req.user.id, id.data, { lock: true });
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      if (booking.vendor_verification_status !== 'verified') {
        throw httpError('Vendor verification is required to accept bookings.', 403);
      }
      if (!requestStatuses.includes(booking.status)) throw httpError('This booking is no longer awaiting a response.', 409);
      const settings = await loadSystemSettings(tx, ['booking_confirmation_workflow']);
      if (settings.booking_confirmation_workflow === 'administrator_approval') {
        throw httpError('Bookings require administrator approval before confirmation.', 409);
      }
      const scheduledDate = booking.scheduled_date || booking.start_date;
      if (!scheduledDate || new Date(scheduledDate) <= new Date()) {
        throw httpError('A booking cannot be confirmed after its scheduled date.', 409);
      }
      const availability = await checkBookingDateAvailability(tx, {
        vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate,
      });
      await reserveBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate, availability });
      await updateStatus(tx, req, booking, 'accepted');
    });
    return res.json({ success: true, data: { id: id.data, status: 'accepted' } });
  }));

  router.post('/:id/decline', requirePermission('bookings.manage_status'), asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    const parsed = rejectionSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'A decline reason of at least five characters is required.' });
    }
    await withRequiredTransaction(database, async (tx) => {
      const booking = await getOwnedBooking(tx, req.user.id, id.data, { lock: true });
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      if (!requestStatuses.includes(booking.status)) throw httpError('This booking is no longer awaiting a response.', 409);
      await updateStatus(tx, req, booking, 'rejected', parsed.data.reason);
    });
    return res.json({ success: true, data: { id: id.data, status: 'rejected' } });
  }));

  router.post('/:id/reschedule', requirePermission('bookings.manage_status'), asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    const parsed = rescheduleSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Provide a future date and a reason of at least five characters.' });
    }
    const scheduledDate = dateForDatabase(parsed.data.scheduledDate);
    if (!scheduledDate) return res.status(400).json({ error: 'Enter a valid future booking date and time.' });
    let bookingStatus = '';
    await withRequiredTransaction(database, async (tx) => {
      const booking = await getOwnedBooking(tx, req.user.id, id.data, { lock: true });
      if (!booking) throw httpError('Booking not found.', 404);
      bookingStatus = booking.status;
      await lockBookingVendor(tx, booking.vendor_id);
      if (!activeStatuses.includes(booking.status)) throw httpError('This booking cannot be rescheduled in its current status.', 409);
      const settings = await loadSystemSettings(tx, ['booking_rescheduling_enabled', 'booking_reschedule_cutoff_hours']);
      if (settings.booking_rescheduling_enabled === false || settings.booking_rescheduling_enabled === 'false'
        || settings.booking_rescheduling_enabled === '0') {
        throw httpError('Booking rescheduling is disabled by the current system policy.', 409);
      }
      const previousDate = booking.scheduled_date || booking.start_date;
      if (!previousDate || new Date(previousDate) <= new Date()) {
        throw httpError('A booking cannot be rescheduled after its scheduled date.', 409);
      }
      if (new Date(previousDate).getTime() === new Date(scheduledDate).getTime()) {
        throw httpError('Choose a different date and time for the proposal.', 400);
      }
      const cutoffHours = Number(settings.booking_reschedule_cutoff_hours ?? 24);
      if (new Date(previousDate).getTime() - Date.now() <= cutoffHours * 3600000) {
        throw httpError('This booking is inside the configured rescheduling cutoff.', 409);
      }
      const availability = await checkBookingDateAvailability(tx, {
        vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate,
      });
      if (confirmedStatuses.includes(booking.status)) {
        await reserveBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate, availability });
      }
      await tx.query(
        'UPDATE bookings SET scheduled_date = $1, moderation_reason = $2 WHERE id = $3 AND vendor_id = $4',
        [scheduledDate, parsed.data.reason, booking.id, booking.vendor_id],
      );
      await writeHistory(tx, req, booking, 'rescheduled', booking.status, parsed.data.reason, {
        from: previousDate,
        to: scheduledDate,
      });
      if (confirmedStatuses.includes(booking.status)) {
        await releaseBookingDate(tx, {
          vendorId: booking.vendor_id,
          bookingId: booking.id,
          scheduledDate: previousDate,
        });
      }
      await notifyCustomer(
        tx,
        req,
        booking,
        'Booking date changed',
        `Your booking for ${booking.event_title} has been proposed for ${scheduledDate}. Reason: ${parsed.data.reason}`,
        `rescheduled-${scheduledDate}`,
      );
    });
    return res.json({
      success: true,
      data: { id: id.data, scheduledDate, status: bookingStatus },
    });
  }));

  router.post('/:id/complete', requirePermission('bookings.manage_status'), asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Booking ID is invalid.' });
    await withRequiredTransaction(database, async (tx) => {
      const booking = await getOwnedBooking(tx, req.user.id, id.data, { lock: true });
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      if (!confirmedStatuses.includes(booking.status)) throw httpError('Only a confirmed booking can be completed.', 409);
      const scheduledDate = booking.scheduled_date || booking.start_date;
      if (!scheduledDate || new Date(scheduledDate) > new Date()) {
        throw httpError('A booking cannot be marked completed before its scheduled date.', 409);
      }
      await updateStatus(tx, req, booking, 'completed');
      await releaseBookingDate(tx, {
        vendorId: booking.vendor_id,
        bookingId: booking.id,
        scheduledDate,
      });
    });
    return res.json({ success: true, data: { id: id.data, status: 'completed' } });
  }));

  router.post('/:id/cancel', requirePermission('bookings.manage_status'), asyncHandler(async (req, res) => {
    const id = bookingIdSchema.safeParse(req.params.id);
    const parsed = cancellationSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'A cancellation reason of at least five characters is required.' });
    }
    await withRequiredTransaction(database, async (tx) => {
      const booking = await getOwnedBooking(tx, req.user.id, id.data, { lock: true });
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      if (!activeStatuses.includes(booking.status)) throw httpError('This booking cannot be cancelled in its current status.', 409);
      const scheduledDate = booking.scheduled_date || booking.start_date;
      const settings = await loadSystemSettings(tx, ['booking_cancellation_cutoff_hours']);
      const cutoffHours = Number(settings.booking_cancellation_cutoff_hours ?? 24);
      if (scheduledDate && new Date(scheduledDate).getTime() - Date.now() <= cutoffHours * 3600000) {
        throw httpError('This booking is inside the configured cancellation cutoff.', 409);
      }
      await updateStatus(tx, req, booking, 'cancelled', parsed.data.reason);
      await releaseBookingDate(tx, {
        vendorId: booking.vendor_id,
        bookingId: booking.id,
        scheduledDate,
      });
    });
    return res.json({ success: true, data: { id: id.data, status: 'cancelled' } });
  }));

  return router;
}
