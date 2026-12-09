import { createHash } from 'node:crypto';
import express, { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { requirePermission } from '../middleware/rbac.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { createR2ObjectKey, MAX_PROFILE_PHOTO_BYTES, validateProfilePhoto } from '../lib/profilePhoto.js';
import { dateTimeSchema, eventDetailsSchema, partialEventSchema, toMysqlDateTime } from '../lib/eventInput.js';

const providerEventStatuses = ['all', 'upcoming', 'ongoing', 'completed', 'drafts', 'cancelled', 'archived'];
const eventSortOrders = {
  date_asc: 'e.start_date ASC, e.id DESC',
  date_desc: 'e.start_date DESC, e.id DESC',
  newest: 'e.created_at DESC, e.id DESC',
  oldest: 'e.created_at ASC, e.id ASC',
};
const liveStatuses = ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'];
const eventIdSchema = z.coerce.number().int().positive();
const eventImageUpload = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: MAX_PROFILE_PHOTO_BYTES,
});
const amountSchema = z.preprocess(
  (value) => value === '' || value === undefined || value === null ? null : value,
  z.union([z.null(), z.coerce.number().finite().min(0).max(10000000)]),
);
const eventMediaUrlSchema = z.string().trim().max(1000).url()
  .refine((value) => /^https?:\/\//i.test(value), 'Image URLs must use HTTP or HTTPS.')
  .or(z.string().trim().max(1000).regex(/^\/api\/platform\/events\/\d+\/media\/\d+$/));
const optionalTicketDate = z.preprocess(
  (value) => value === '' || value === undefined || value === null ? null : value,
  z.union([z.null(), dateTimeSchema]),
);
const ticketTypeSchema = z.object({
  id: z.coerce.number().int().positive().optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(''),
  price: z.preprocess(
    (value) => value === '' || value === undefined || value === null ? 0 : value,
    z.coerce.number().finite().min(0).max(10000000),
  ),
  capacity: z.coerce.number().int().min(0).max(1000000),
  salesStart: optionalTicketDate.optional().default(null),
  salesEnd: optionalTicketDate.optional().default(null),
  status: z.enum(['active', 'inactive']).default('active'),
}).strict().superRefine((ticket, context) => {
  if (ticket.salesStart && ticket.salesEnd && Date.parse(ticket.salesEnd) < Date.parse(ticket.salesStart)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['salesEnd'], message: 'Ticket sales end must be after sales start.' });
  }
});
const ticketTypesSchema = z.array(ticketTypeSchema).max(20).superRefine((tickets, context) => {
  const names = new Set();
  tickets.forEach((ticket, index) => {
    const normalizedName = ticket.name.toLocaleLowerCase();
    if (names.has(normalizedName)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: [index, 'name'], message: 'Ticket type names must be unique.' });
    }
    names.add(normalizedName);
  });
});
const galleryImagesSchema = z.array(eventMediaUrlSchema).max(12);
const eventSchema = eventDetailsSchema.extend({
  galleryImages: galleryImagesSchema.optional().default([]),
  ticketPrice: amountSchema.optional().default(null),
  currency: z.string().trim().length(3).toUpperCase().default('ETB'),
  ticketTypes: ticketTypesSchema.optional(),
}).strict();
const eventUpdateSchema = partialEventSchema.extend({
  galleryImages: galleryImagesSchema.optional(),
  ticketPrice: amountSchema.optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
  ticketTypes: ticketTypesSchema.optional(),
}).strict();
const dateFilter = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  })
  .or(z.literal(''))
  .default('');

const listQuerySchema = z.object({
  status: z.preprocess((value) => value || 'all', z.enum(providerEventStatuses)),
  search: z.string().trim().max(120).default(''),
  category: z.string().trim().max(80).default(''),
  from: dateFilter,
  to: dateFilter,
  sort: z.preprocess((value) => value || 'date_asc', z.enum(Object.keys(eventSortOrders))),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
}).strict().superRefine((query, context) => {
  if (query.from && query.to && query.from > query.to) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'End date must be on or after start date.' });
  }
});

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function mapDate(value) {
  return value == null ? null : toMysqlDateTime(value);
}

function mapEvent(row) {
  const ticketTypes = Array.isArray(row.ticket_types)
    ? row.ticket_types
    : typeof row.ticket_types === 'string'
      ? JSON.parse(row.ticket_types)
      : [];
  return {
    id: Number(row.id),
    title: row.title,
    type: row.event_type,
    category: row.event_type,
    description: row.description || '',
    city: row.city || '',
    venue: row.venue || '',
    location: [row.venue, row.city].filter(Boolean).join(', '),
    startDate: row.start_date,
    endDate: row.end_date,
    guestCount: row.guest_count == null ? null : Number(row.guest_count),
    capacity: row.capacity == null ? null : Number(row.capacity),
    budget: row.budget == null ? null : Number(row.budget),
    ticketPrice: row.ticket_price == null ? null : Number(row.ticket_price),
    currency: String(row.currency || 'ETB').trim(),
    ticketTypes: ticketTypes.map((ticket) => ({
      id: Number(ticket.id),
      name: ticket.name,
      description: ticket.description || '',
      price: Number(ticket.price),
      capacity: Number(ticket.capacity),
      soldQuantity: Number(ticket.sold_quantity || 0),
      salesStart: ticket.sales_start || null,
      salesEnd: ticket.sales_end || null,
      status: ticket.status || 'active',
    })),
    coverImageUrl: row.cover_image_url || '',
    galleryImages: Array.isArray(row.gallery_images) ? row.gallery_images : [],
    status: row.status,
    archived: Boolean(row.archived_at),
    publishedAt: row.published_at || null,
    bookingCount: Number(row.booking_count || 0),
    bookedCount: Number(row.booked_count || 0),
    createdAt: row.created_at,
  };
}

function dateRangeIsValid(startDate, endDate) {
  return !startDate || !endDate || Date.parse(endDate) > Date.parse(startDate);
}

function isFuture(value) {
  return Date.parse(value) > Date.now();
}

function eventProjection(alias = 'e') {
  const prefix = alias ? `${alias}.` : '';
  return ` ${prefix}id, ${prefix}title, ${prefix}event_type, ${prefix}description, ${prefix}city, ${prefix}venue,
          ${prefix}start_date, ${prefix}end_date, ${prefix}guest_count, ${prefix}capacity, ${prefix}budget,
          ${prefix}ticket_price, ${prefix}currency, ${prefix}cover_image_url, ${prefix}gallery_images,
          ${prefix}status, ${prefix}published_at, ${prefix}created_at, ${prefix}archived_at`;
}

function ticketTypesProjection(alias = 'e') {
  return `COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', tt.id, 'name', tt.name, 'description', tt.description,
      'price', tt.price, 'capacity', tt.capacity, 'sold_quantity', tt.sold_quantity,
      'sales_start', tt.sales_start, 'sales_end', tt.sales_end, 'status', tt.status
    ) ORDER BY tt.id)
    FROM event_ticket_types tt WHERE tt.event_id = ${alias}.id
  ), '[]'::jsonb) AS ticket_types`;
}

function normalizeTicketTypes(event) {
  if (event.ticketTypes !== undefined) return event.ticketTypes;
  if (event.ticketPrice === null || event.ticketPrice === undefined) return [];
  if (!event.capacity) throw httpError('Set a positive event capacity before setting a ticket price.', 400);
  return [{
    name: 'General Admission',
    description: '',
    price: event.ticketPrice,
    capacity: event.capacity,
    salesStart: null,
    salesEnd: null,
    status: 'active',
  }];
}

function lowestActiveTicketPrice(ticketTypes) {
  const prices = ticketTypes.filter((ticket) => ticket.status === 'active').map((ticket) => Number(ticket.price));
  return prices.length ? Math.min(...prices) : null;
}

async function applyTicketTypes(tx, eventId, ticketTypes, eventCapacity) {
  if (eventCapacity !== null && eventCapacity !== undefined
    && ticketTypes.filter((ticket) => ticket.status === 'active')
      .reduce((total, ticket) => total + ticket.capacity, 0) > Number(eventCapacity)) {
    throw httpError('The combined ticket capacity cannot exceed event capacity.', 400);
  }

  const existingResult = await tx.query(
    `SELECT id, name, price, capacity, sold_quantity, sales_start, sales_end, status
     FROM event_ticket_types WHERE event_id = $1 FOR UPDATE`,
    [eventId],
  );
  const existingById = new Map(existingResult.rows.map((ticket) => [Number(ticket.id), ticket]));
  const providedIds = new Set(ticketTypes.filter((ticket) => ticket.id).map((ticket) => ticket.id));
  if (providedIds.size !== ticketTypes.filter((ticket) => ticket.id).length) {
    throw httpError('Ticket type IDs must be unique.', 400);
  }

  for (const ticket of ticketTypes) {
    const current = ticket.id ? existingById.get(ticket.id) : null;
    if (ticket.id && !current) throw httpError('A ticket type does not belong to this event.', 400);
    const duplicateName = [...existingById.values()].some((existing) => (
      Number(existing.id) !== Number(current?.id)
      && String(existing.name).toLocaleLowerCase() === ticket.name.toLocaleLowerCase()
    ));
    if (duplicateName) throw httpError('Ticket type names must be unique for this event.', 400);

    if (current) {
      const reservations = await tx.query(
        `SELECT COALESCE(SUM(quantity), 0)::int AS quantity
         FROM event_ticket_bookings
         WHERE ticket_type_id = $1 AND booking_status = 'pending_payment'
           AND created_at >= NOW() - INTERVAL '15 minutes'`,
        [current.id],
      );
      if (ticket.capacity < Number(current.sold_quantity)
        + Number(reservations.rows[0]?.quantity || 0)) {
        throw httpError('Ticket capacity cannot be lower than tickets sold or reserved.', 409);
      }
      await tx.query(
        `UPDATE event_ticket_types
         SET name = $1, description = $2, price = $3, capacity = $4,
             sales_start = $5, sales_end = $6, status = $7, updated_at = CURRENT_TIMESTAMP
         WHERE id = $8 AND event_id = $9`,
        [
          ticket.name, ticket.description || null, ticket.price, ticket.capacity,
          mapDate(ticket.salesStart), mapDate(ticket.salesEnd), ticket.status, current.id, eventId,
        ],
      );
    } else {
      await tx.query(
        `INSERT INTO event_ticket_types
          (event_id, name, description, price, capacity, sales_start, sales_end, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          eventId, ticket.name, ticket.description || null, ticket.price, ticket.capacity,
          mapDate(ticket.salesStart), mapDate(ticket.salesEnd), ticket.status,
        ],
      );
    }
  }

  for (const existing of existingById.values()) {
    if (!providedIds.has(Number(existing.id)) && existing.status !== 'inactive') {
      await tx.query(
        `UPDATE event_ticket_types SET status = 'inactive', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND event_id = $2`,
        [existing.id, eventId],
      );
    }
  }

  const activeCapacity = await tx.query(
    `SELECT COALESCE(SUM(capacity), 0)::int AS total
     FROM event_ticket_types WHERE event_id = $1 AND status = 'active'`,
    [eventId],
  );
  if (eventCapacity !== null && eventCapacity !== undefined
    && Number(activeCapacity.rows[0]?.total || 0) > Number(eventCapacity)) {
    throw httpError('The combined ticket capacity cannot exceed event capacity.', 400);
  }

  const saved = await tx.query(
    `SELECT id, name, description, price, capacity, sold_quantity, sales_start, sales_end, status
     FROM event_ticket_types WHERE event_id = $1 ORDER BY id`,
    [eventId],
  );
  return saved.rows;
}

function csvCell(value) {
  const text = String(value ?? '');
  const safe = /^[\u0000-\u0020]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function createPostgresProviderEventsRouter({ database: databaseInput, storage = null }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  const router = Router();

  async function setAttendance(req, res, action) {
    const eventId = eventIdSchema.safeParse(req.params.id);
    const bookingId = eventIdSchema.safeParse(req.params.bookingId);
    if (!eventId.success || !bookingId.success) {
      return res.status(400).json({ error: 'Event or booking ID is invalid.' });
    }

    const attendance = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        `SELECT tb.id, tb.booking_reference, tb.booking_status, e.status AS event_status,
                a.checked_in_at, a.checked_out_at
         FROM event_ticket_bookings tb
         JOIN events e ON e.id = tb.event_id
         LEFT JOIN event_ticket_attendance a ON a.booking_id = tb.id
         WHERE e.id = $1 AND tb.id = $2 AND e.organizer_id = $3
         FOR UPDATE OF tb`,
        [eventId.data, bookingId.data, req.user.id],
      );
      const booking = selected.rows[0];
      if (!booking) throw httpError('Attendee booking not found.', 404);
      if (booking.event_status === 'cancelled') throw httpError('A cancelled event cannot check in attendees.', 409);
      if (booking.booking_status !== 'confirmed') throw httpError('Only confirmed ticket bookings can be checked in.', 409);

      let updated;
      if (action === 'check-in') {
        updated = await tx.query(
          `INSERT INTO event_ticket_attendance (booking_id, checked_in_at, checked_in_by)
           VALUES ($1, CURRENT_TIMESTAMP, $2)
           ON CONFLICT (booking_id) DO UPDATE
             SET checked_in_at = CURRENT_TIMESTAMP, checked_in_by = EXCLUDED.checked_in_by,
                 updated_at = CURRENT_TIMESTAMP
             WHERE event_ticket_attendance.checked_in_at IS NULL
           RETURNING checked_in_at, checked_out_at`,
          [booking.id, req.user.id],
        );
      } else {
        updated = await tx.query(
          `UPDATE event_ticket_attendance
           SET checked_out_at = CURRENT_TIMESTAMP, checked_out_by = $2, updated_at = CURRENT_TIMESTAMP
           WHERE booking_id = $1 AND checked_in_at IS NOT NULL AND checked_out_at IS NULL
           RETURNING checked_in_at, checked_out_at`,
          [booking.id, req.user.id],
        );
      }
      if (!updated.rows[0]) {
        throw httpError(action === 'check-in'
          ? 'This booking has already been checked in.'
          : 'This booking is not checked in or has already been checked out.', 409);
      }
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, $3, $4, $4, $5::jsonb)`,
        [
          eventId.data, req.user.id, `event.attendee.${action.replace('-', '_')}`,
          booking.event_status, JSON.stringify({ bookingId: Number(booking.id), reference: booking.booking_reference }),
        ],
      );
      return {
        bookingId: Number(booking.id),
        reference: booking.booking_reference,
        attendanceStatus: updated.rows[0].checked_out_at ? 'checked_out' : 'checked_in',
        checkedInAt: updated.rows[0].checked_in_at,
        checkedOutAt: updated.rows[0].checked_out_at || null,
      };
    });

    return res.json({ success: true, data: attendance });
  }

  router.use((req, _res, next) => {
    req.user = req.platformUser;
    next();
  });

  router.get('/', requirePermission('events.view_own'), asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event filters are invalid.' });
    const { status, search, category, from, to, sort, page, pageSize } = parsed.data;
    const filters = {
      all: 'e.archived_at IS NULL',
      upcoming: `e.archived_at IS NULL AND e.start_date >= CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}')`,
      ongoing: `e.archived_at IS NULL AND (e.status = 'in_progress' OR (e.start_date <= CURRENT_TIMESTAMP AND e.end_date >= CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}')))`,
      completed: `e.archived_at IS NULL AND (e.status = 'completed' OR (e.end_date < CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}')))`,
      drafts: "e.archived_at IS NULL AND e.status IN ('draft', 'pending_approval', 'rejected')",
      cancelled: "e.archived_at IS NULL AND e.status = 'cancelled'",
      archived: 'e.archived_at IS NOT NULL',
    };
    const values = [req.user.id];
    const clauses = ['e.organizer_id = $1', filters[status]];
    if (search) {
      values.push(`%${search}%`);
      clauses.push(`(e.title ILIKE $${values.length} OR e.city ILIKE $${values.length} OR e.venue ILIKE $${values.length})`);
    }
    if (category) {
      values.push(category);
      clauses.push(`e.event_type = $${values.length}`);
    }
    if (from) {
      values.push(from);
      clauses.push(`e.start_date >= $${values.length}::timestamptz`);
    }
    if (to) {
      values.push(to);
      clauses.push(`e.start_date < ($${values.length}::date + INTERVAL '1 day')`);
    }
    const where = clauses.join(' AND ');
    const [counts, summary, totalResult, events, categories] = await Promise.all([
      database.query(
        `SELECT
           COUNT(*) FILTER (WHERE e.archived_at IS NULL AND e.start_date >= CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}'))::int AS upcoming,
           COUNT(*) FILTER (WHERE e.archived_at IS NULL AND (e.status = 'in_progress' OR (e.start_date <= CURRENT_TIMESTAMP AND e.end_date >= CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}'))))::int AS ongoing,
           COUNT(*) FILTER (WHERE e.archived_at IS NULL AND (e.status = 'completed' OR (e.end_date < CURRENT_TIMESTAMP AND e.status IN ('${liveStatuses.join("','")}'))))::int AS completed,
           COUNT(*) FILTER (WHERE e.archived_at IS NULL AND e.status IN ('draft', 'pending_approval', 'rejected'))::int AS drafts,
           COUNT(*) FILTER (WHERE e.archived_at IS NULL AND e.status = 'cancelled')::int AS cancelled,
           COUNT(*) FILTER (WHERE e.archived_at IS NOT NULL)::int AS archived
         FROM events e WHERE e.organizer_id = $1`,
        [req.user.id],
      ),
      database.query(
        `SELECT COUNT(*)::int AS total_events,
                COUNT(*) FILTER (WHERE e.archived_at IS NULL AND e.status IN ('${liveStatuses.join("','")}'))::int AS published_events,
                COUNT(*) FILTER (WHERE e.archived_at IS NULL AND e.status IN ('draft', 'pending_approval', 'rejected'))::int AS review_events,
                COALESCE((
                  SELECT SUM(tb.quantity) FROM event_ticket_bookings tb
                  JOIN events owned ON owned.id = tb.event_id
                  WHERE owned.organizer_id = $1 AND owned.archived_at IS NULL AND tb.booking_status = 'confirmed'
                ), 0)::int AS attendees,
                COALESCE((
                  SELECT jsonb_object_agg(currency, amount)
                  FROM (
                    SELECT COALESCE(NULLIF(BTRIM(owned.currency), ''), 'ETB') AS currency,
                           SUM(tb.total_amount)::numeric(14,2) AS amount
                    FROM event_ticket_bookings tb
                    JOIN events owned ON owned.id = tb.event_id
                    WHERE owned.organizer_id = $1 AND owned.archived_at IS NULL AND tb.payment_status = 'paid'
                    GROUP BY COALESCE(NULLIF(BTRIM(owned.currency), ''), 'ETB')
                  ) revenue_by_currency
                ), '{}'::jsonb) AS revenue_by_currency,
                (SELECT COUNT(*)::int FROM event_ticket_bookings tb
                 JOIN events owned ON owned.id = tb.event_id
                 WHERE owned.organizer_id = $1 AND owned.archived_at IS NULL AND tb.booking_status <> 'cancelled') AS bookings
         FROM events e WHERE e.organizer_id = $1 AND e.archived_at IS NULL`,
        [req.user.id],
      ),
      database.query(`SELECT COUNT(*)::int AS total FROM events e WHERE ${where}`, values),
      database.query(
        `SELECT ${eventProjection()}, ${ticketTypesProjection()},
                (SELECT COUNT(*)::int FROM event_ticket_bookings tb
                  WHERE tb.event_id = e.id AND tb.booking_status <> 'cancelled') AS booking_count,
                (SELECT COALESCE(SUM(tb.quantity), 0)::int FROM event_ticket_bookings tb
                  WHERE tb.event_id = e.id AND tb.booking_status = 'confirmed') AS booked_count
         FROM events e
         WHERE ${where}
         ORDER BY ${eventSortOrders[sort]}
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, (page - 1) * pageSize],
      ),
      database.query(
        `SELECT DISTINCT e.event_type
         FROM events e
         WHERE e.organizer_id = $1 AND e.archived_at IS NULL AND e.event_type IS NOT NULL AND BTRIM(e.event_type) <> ''
         ORDER BY e.event_type`,
        [req.user.id],
      ),
    ]);
    const total = Number(totalResult.rows[0]?.total || 0);
    return res.json({
      success: true,
      data: events.rows.map(mapEvent),
      categories: categories.rows.map((row) => row.event_type),
      counts: Object.fromEntries(Object.entries(counts.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
      summary: {
        ...Object.fromEntries(Object.entries(summary.rows[0] || {})
          .filter(([key]) => key !== 'revenue_by_currency')
          .map(([key, value]) => [key, Number(value || 0)])),
        revenue_by_currency: typeof summary.rows[0]?.revenue_by_currency === 'string'
          ? JSON.parse(summary.rows[0].revenue_by_currency)
          : summary.rows[0]?.revenue_by_currency || {},
      },
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }));

  router.delete('/:id', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        'SELECT id, status, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = selected.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (event.archived_at) return { id: id.data, archived: true };
      if (!['draft', 'rejected'].includes(event.status)) {
        throw httpError('Only draft or rejected events can be archived.', 409);
      }
      const linkedBookings = await tx.query(
        `SELECT EXISTS (SELECT 1 FROM bookings WHERE event_id = $1) AS vendor_bookings,
                EXISTS (SELECT 1 FROM event_ticket_bookings WHERE event_id = $1) AS ticket_bookings`,
        [id.data],
      );
      if (linkedBookings.rows[0]?.vendor_bookings || linkedBookings.rows[0]?.ticket_bookings) {
        throw httpError('Events with bookings cannot be archived.', 409);
      }
      await tx.query(
        `UPDATE events SET archived_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND organizer_id = $2 AND archived_at IS NULL`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.archived', $3, $3, '{}'::jsonb)`,
        [id.data, req.user.id, event.status],
      );
      return { id: id.data, archived: true };
    });
    return res.json({ success: true, data: result });
  }));

  router.post('/:id/restore', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        'SELECT id, status, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = selected.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (!event.archived_at) return { id: id.data, archived: false };
      if (!['draft', 'rejected'].includes(event.status)) {
        throw httpError('Only draft or rejected events can be restored.', 409);
      }
      await tx.query(
        `UPDATE events SET archived_at = NULL
         WHERE id = $1 AND organizer_id = $2 AND archived_at IS NOT NULL`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.restored', $3, $3, '{}'::jsonb)`,
        [id.data, req.user.id, event.status],
      );
      return { id: id.data, archived: false };
    });
    return res.json({ success: true, data: result });
  }));

  router.post('/', requirePermission('events.create'), asyncHandler(async (req, res) => {
    const parsed = eventSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event details are invalid.' });
    const event = parsed.data;
    if (!dateRangeIsValid(event.startDate, event.endDate)) return res.status(400).json({ error: 'End date and time must be after the start.' });
    if (!isFuture(event.startDate)) return res.status(400).json({ error: 'A new event must start in the future.' });
    const ticketTypes = normalizeTicketTypes(event);
    const ticketPrice = lowestActiveTicketPrice(ticketTypes);
    if (event.capacity !== null
      && ticketTypes.filter((ticket) => ticket.status === 'active')
        .reduce((total, ticket) => total + ticket.capacity, 0) > event.capacity) {
      return res.status(400).json({ error: 'The combined ticket capacity cannot exceed event capacity.' });
    }
    if ([event.coverImageUrl, ...event.galleryImages].some((url) => url.startsWith('/api/platform/events/'))) {
      return res.status(400).json({ error: 'Create the event before adding uploaded images.' });
    }
    const result = await database.inTransaction(async (tx) => {
      const created = await tx.query(
        `INSERT INTO events
          (organizer_id, title, event_type, description, city, venue, start_date, end_date, guest_count,
           capacity, budget, ticket_price, currency, cover_image_url, gallery_images, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, 'draft')
         RETURNING ${eventProjection('')}`,
        [
          req.user.id, event.title, event.type, event.description, event.city, event.venue,
          mapDate(event.startDate), mapDate(event.endDate), event.guestCount, event.capacity, event.budget,
          ticketPrice, event.currency, event.coverImageUrl, JSON.stringify(event.galleryImages || []),
        ],
      );
      const savedTicketTypes = await applyTicketTypes(tx, created.rows[0].id, ticketTypes, event.capacity);
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.created', NULL, 'draft', $3::jsonb)`,
        [created.rows[0].id, req.user.id, JSON.stringify({ title: event.title })],
      );
      return { ...created.rows[0], ticket_types: savedTicketTypes };
    });
    return res.status(201).json({ success: true, data: mapEvent(result) });
  }));

  router.get('/:id', requirePermission('events.view_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const eventResult = await database.query(
      `SELECT ${eventProjection()}, ${ticketTypesProjection()},
              (SELECT COUNT(*)::int FROM event_ticket_bookings tb
                WHERE tb.event_id = e.id AND tb.booking_status <> 'cancelled') AS booking_count,
              (SELECT COALESCE(SUM(tb.quantity), 0)::int FROM event_ticket_bookings tb
                WHERE tb.event_id = e.id AND tb.booking_status = 'confirmed') AS booked_count
       FROM events e WHERE e.id = $1 AND e.organizer_id = $2`,
      [id.data, req.user.id],
    );
    const event = eventResult.rows[0];
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const [attendees, revenue, history] = await Promise.all([
      database.query(
        `SELECT tb.id, tb.booking_reference, tb.quantity, tb.total_amount, tb.payment_status,
                tb.booking_status, tb.created_at, u.full_name AS attendee_name,
                tt.name AS ticket_name, a.checked_in_at, a.checked_in_by,
                a.checked_out_at, a.checked_out_by
         FROM event_ticket_bookings tb
         JOIN events e ON e.id = tb.event_id
         JOIN users u ON u.id = tb.customer_id
         JOIN event_ticket_types tt ON tt.id = tb.ticket_type_id
         LEFT JOIN event_ticket_attendance a ON a.booking_id = tb.id
         WHERE e.id = $1 AND e.organizer_id = $2
         ORDER BY tb.created_at DESC, tb.id DESC`,
        [id.data, req.user.id],
      ),
      database.query(
        `SELECT COALESCE(SUM(tb.total_amount) FILTER (WHERE tb.payment_status = 'paid'), 0)::numeric(14,2) AS total,
                COUNT(*) FILTER (WHERE tb.payment_status = 'paid')::int AS paid_orders,
                COUNT(*) FILTER (WHERE tb.payment_status <> 'paid' AND tb.booking_status <> 'cancelled')::int AS pending_orders
         FROM event_ticket_bookings tb
         JOIN events e ON e.id = tb.event_id
         WHERE e.id = $1 AND e.organizer_id = $2`,
        [id.data, req.user.id],
      ),
      database.query(
        `SELECT h.id, h.action, h.from_status, h.to_status, h.reason, h.details, h.created_at,
                u.full_name AS actor_name
         FROM event_history h
         JOIN events e ON e.id = h.event_id
         LEFT JOIN users u ON u.id = h.actor_id
         WHERE e.id = $1 AND e.organizer_id = $2
         ORDER BY h.created_at DESC, h.id DESC`,
        [id.data, req.user.id],
      ),
    ]);
    return res.json({
      success: true,
      data: {
        event: mapEvent(event),
        attendees: attendees.rows.map((row) => ({
          id: Number(row.id), reference: row.booking_reference, attendeeName: row.attendee_name || 'Attendee',
          ticket: row.ticket_name, quantity: Number(row.quantity), amount: Number(row.total_amount),
          paymentStatus: row.payment_status, bookingStatus: row.booking_status, bookedAt: row.created_at,
          attendanceStatus: row.checked_out_at ? 'checked_out' : row.checked_in_at ? 'checked_in' : 'registered',
          checkedInAt: row.checked_in_at || null,
          checkedOutAt: row.checked_out_at || null,
        })),
        revenue: {
          amount: Number(revenue.rows[0]?.total || 0),
          currency: event.currency || 'ETB',
          paidOrders: Number(revenue.rows[0]?.paid_orders || 0),
          pendingOrders: Number(revenue.rows[0]?.pending_orders || 0),
        },
        attendance: {
          registeredTickets: attendees.rows
            .filter((row) => row.booking_status === 'confirmed')
            .reduce((total, row) => total + Number(row.quantity), 0),
          checkedInTickets: attendees.rows
            .filter((row) => row.booking_status === 'confirmed' && row.checked_in_at)
            .reduce((total, row) => total + Number(row.quantity), 0),
          checkedOutTickets: attendees.rows
            .filter((row) => row.booking_status === 'confirmed' && row.checked_out_at)
            .reduce((total, row) => total + Number(row.quantity), 0),
        },
        history: history.rows,
      },
    });
  }));

  router.get('/:id/attendees/export', requirePermission('events.view_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const attendees = await database.query(
      `SELECT tb.booking_reference, u.full_name AS attendee_name, tt.name AS ticket_name,
              tb.quantity, tb.booking_status, tb.payment_status,
              a.checked_in_at, a.checked_out_at
       FROM event_ticket_bookings tb
       JOIN events e ON e.id = tb.event_id
       JOIN users u ON u.id = tb.customer_id
       JOIN event_ticket_types tt ON tt.id = tb.ticket_type_id
       LEFT JOIN event_ticket_attendance a ON a.booking_id = tb.id
       WHERE e.id = $1 AND e.organizer_id = $2 AND tb.booking_status = 'confirmed'
       ORDER BY tb.created_at, tb.id`,
      [id.data, req.user.id],
    );
    const rows = [
      ['Booking reference', 'Attendee', 'Ticket type', 'Quantity', 'Payment status', 'Attendance status', 'Checked in at', 'Checked out at'],
      ...attendees.rows.map((row) => [
        row.booking_reference,
        row.attendee_name,
        row.ticket_name,
        row.quantity,
        row.payment_status,
        row.checked_out_at ? 'checked_out' : row.checked_in_at ? 'checked_in' : 'registered',
        row.checked_in_at,
        row.checked_out_at,
      ]),
    ];
    const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="event-${id.data}-attendance.csv"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(csv);
  }));

  router.post('/:id/attendees/:bookingId/check-in', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    return setAttendance(req, res, 'check-in');
  }));

  router.post('/:id/attendees/:bookingId/check-out', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    return setAttendance(req, res, 'check-out');
  }));

  router.put('/:id', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const parsed = eventUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event details are invalid.' });
    const patch = Object.fromEntries(Object.keys(req.body || {}).map((key) => [key, parsed.data[key]]));
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Provide at least one event field to update.' });
    const result = await database.inTransaction(async (tx) => {
      const currentResult = await tx.query(
        'SELECT id, status, start_date, end_date, capacity, ticket_price, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const current = currentResult.rows[0];
      if (!current) throw httpError('Event not found.', 404);
      if (current.archived_at) throw httpError('Archived events cannot be edited.', 409);
      if (['completed', 'cancelled'].includes(current.status)) throw httpError('Completed or cancelled events cannot be edited.', 409);
      if (!dateRangeIsValid(patch.startDate ?? current.start_date, patch.endDate === undefined ? current.end_date : patch.endDate)) {
        throw httpError('End date and time must be after the start.', 400);
      }
      let ticketTypes;
      if (patch.ticketTypes !== undefined || patch.ticketPrice !== undefined) {
        if (patch.ticketTypes !== undefined) {
          ticketTypes = patch.ticketTypes;
        } else {
          const currentTickets = await tx.query(
            `SELECT id, name, description, price, capacity, sales_start, sales_end, status
             FROM event_ticket_types WHERE event_id = $1 ORDER BY id FOR UPDATE`,
            [id.data],
          );
          if (currentTickets.rows.filter((ticket) => ticket.status === 'active').length > 1
            && patch.ticketPrice !== null) {
            throw httpError('Update prices through the individual ticket types.', 400);
          }
          ticketTypes = currentTickets.rows.map((ticket) => ({
            id: Number(ticket.id),
            name: ticket.name,
            description: ticket.description || '',
            price: patch.ticketPrice === null ? Number(ticket.price) : Number(patch.ticketPrice ?? ticket.price),
            capacity: Number(ticket.capacity),
            salesStart: ticket.sales_start || null,
            salesEnd: ticket.sales_end || null,
            status: patch.ticketPrice === null ? 'inactive' : ticket.status,
          }));
          if (!ticketTypes.length && patch.ticketPrice !== null) {
            const capacity = patch.capacity === undefined ? current.capacity : patch.capacity;
            if (!capacity) throw httpError('Set a positive event capacity before setting a ticket price.', 400);
            ticketTypes = [{
              name: 'General Admission',
              description: '',
              price: Number(patch.ticketPrice),
              capacity: Number(capacity),
              salesStart: null,
              salesEnd: null,
              status: 'active',
            }];
          }
        }
        patch.ticketPrice = lowestActiveTicketPrice(ticketTypes);
      }
      const nextCapacity = patch.capacity === undefined ? current.capacity : patch.capacity;
      if (nextCapacity !== null && nextCapacity !== undefined) {
        const configuredCapacity = await tx.query(
          `SELECT COALESCE(SUM(capacity), 0)::int AS total
           FROM event_ticket_types WHERE event_id = $1 AND status = 'active'`,
          [id.data],
        );
        if (Number(configuredCapacity.rows[0]?.total || 0) > Number(nextCapacity)
          && ticketTypes === undefined) {
          throw httpError('The combined ticket capacity cannot exceed event capacity.', 400);
        }
      }
      const mediaUrls = [...(patch.galleryImages || []), patch.coverImageUrl || '']
        .filter((url) => url.startsWith('/api/platform/events/'));
      for (const url of mediaUrls) {
        const match = /^\/api\/platform\/events\/(\d+)\/media\/(\d+)$/.exec(url);
        if (Number(match[1]) !== id.data) throw httpError('An event image does not belong to this event.', 400);
        const media = await tx.query(
          `SELECT em.id FROM event_media em
           JOIN events e ON e.id = em.event_id
           WHERE em.id = $1 AND em.event_id = $2 AND e.organizer_id = $3`,
          [Number(match[2]), id.data, req.user.id],
        );
        if (!media.rows[0]) throw httpError('An event image does not belong to this event.', 400);
      }
      const fields = [
        ['title', 'title'], ['type', 'event_type'], ['description', 'description'], ['city', 'city'],
        ['venue', 'venue'], ['startDate', 'start_date', mapDate], ['endDate', 'end_date', mapDate],
        ['guestCount', 'guest_count'], ['capacity', 'capacity'], ['budget', 'budget'],
        ['ticketPrice', 'ticket_price'], ['currency', 'currency'], ['coverImageUrl', 'cover_image_url'],
        ['galleryImages', 'gallery_images', JSON.stringify],
      ];
      const updates = fields.filter(([key]) => Object.hasOwn(patch, key));
      const values = updates.map(([key, , transform]) => transform ? transform(patch[key]) : patch[key]);
      const assignments = updates.map(([, column], index) => `${column} = $${index + 1}${column === 'gallery_images' ? '::jsonb' : ''}`);
      if (ticketTypes !== undefined) {
        await applyTicketTypes(
          tx,
          id.data,
          ticketTypes,
          patch.capacity === undefined ? current.capacity : patch.capacity,
        );
      }
      values.push(id.data, req.user.id);
      const updated = await tx.query(
        `UPDATE events SET ${assignments.join(', ')}
         WHERE id = $${values.length - 1} AND organizer_id = $${values.length}
         RETURNING ${eventProjection('')}`,
        values,
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.updated', $3, $3, $4::jsonb)`,
        [id.data, req.user.id, current.status, JSON.stringify({
          fields: [...updates.map(([key]) => key), ...(ticketTypes !== undefined ? ['ticketTypes'] : [])],
        })],
      );
      const savedTicketTypes = await tx.query(
        `SELECT id, name, description, price, capacity, sold_quantity, sales_start, sales_end, status
         FROM event_ticket_types WHERE event_id = $1 ORDER BY id`,
        [id.data],
      );
      return { ...updated.rows[0], ticket_types: savedTicketTypes.rows };
    });
    return res.json({ success: true, data: mapEvent(result) });
  }));

  router.post('/:id/publish', requirePermission('events.publish'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        'SELECT id, status, start_date, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = selected.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (event.archived_at) throw httpError('Archived events cannot be submitted for review.', 409);
      if (!['draft', 'rejected'].includes(event.status)) throw httpError('Only draft or rejected events can be submitted for review.', 409);
      if (!isFuture(event.start_date)) throw httpError('Set a future start date before publishing this event.', 409);
      const updated = await tx.query(
        `UPDATE events SET status = 'pending_approval', published_at = NULL
         WHERE id = $1 AND organizer_id = $2 RETURNING ${eventProjection('')}`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.submitted_for_review', $3, 'pending_approval', '{}'::jsonb)`,
        [id.data, req.user.id, event.status],
      );
      return updated.rows[0];
    });
    return res.json({ success: true, data: mapEvent(result) });
  }));

  router.post('/:id/unpublish', requirePermission('events.unpublish'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        'SELECT id, status, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = selected.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (event.archived_at) throw httpError('Archived events cannot be unpublished.', 409);
      if (!liveStatuses.includes(event.status)) throw httpError('Only published events can be unpublished.', 409);
      const bookings = await tx.query(
        `SELECT COUNT(*)::int AS total FROM event_ticket_bookings
         WHERE event_id = $1 AND booking_status = 'confirmed'`,
        [id.data],
      );
      if (Number(bookings.rows[0]?.total || 0)) throw httpError('Events with confirmed ticket bookings cannot be unpublished.', 409);
      const updated = await tx.query(
        `UPDATE events SET status = 'draft', published_at = NULL
         WHERE id = $1 AND organizer_id = $2 RETURNING ${eventProjection('')}`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.unpublished', $3, 'draft', '{}'::jsonb)`,
        [id.data, req.user.id, event.status],
      );
      return updated.rows[0];
    });
    return res.json({ success: true, data: mapEvent(result) });
  }));

  router.post('/:id/cancel', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Cancellation reason must be between 5 and 500 characters.' });
    await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        'SELECT id, title, status, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = selected.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (event.archived_at) throw httpError('Archived events cannot be cancelled.', 409);
      if (['cancelled', 'completed'].includes(event.status)) throw httpError('This event cannot be cancelled in its current status.', 409);
      const affected = await tx.query(
        `SELECT DISTINCT tb.customer_id FROM event_ticket_bookings tb
         JOIN events e ON e.id = tb.event_id
         WHERE e.id = $1 AND e.organizer_id = $2 AND tb.booking_status <> 'cancelled'`,
        [id.data, req.user.id],
      );
      await tx.query(
        `UPDATE events SET status = 'cancelled' WHERE id = $1 AND organizer_id = $2`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, reason, details)
         VALUES ($1, $2, 'event.cancelled', $3, 'cancelled', $4, $5::jsonb)`,
        [id.data, req.user.id, event.status, parsed.data.reason, JSON.stringify({ reason: parsed.data.reason })],
      );
      for (const attendee of affected.rows) {
        const notification = await tx.query(
          `INSERT INTO notifications
            (user_id, title, message, notification_type, related_entity_type, related_entity_id,
             idempotency_key, delivery_channel, delivery_status)
           VALUES ($1, $2, $3, 'event_cancelled', 'event', $4, $5, 'in_app', 'delivered')
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [
            attendee.customer_id,
            `Event cancelled: ${event.title}`,
            `The organizer cancelled this event. Reason: ${parsed.data.reason}`,
            String(id.data),
            `provider-event-cancelled:${id.data}:${attendee.customer_id}`,
          ],
        );
        if (notification.rows[0]) {
          await tx.query(
            `INSERT INTO notification_history (notification_id, actor_id, action, details)
             VALUES ($1, $2, 'created', $3::jsonb)`,
            [notification.rows[0].id, req.user.id, JSON.stringify({ source: 'event_cancelled', channel: 'in_app' })],
          );
        }
      }
    });
    return res.json({ success: true, data: { id: id.data, status: 'cancelled' } });
  }));

  router.post('/:id/duplicate', requirePermission('events.create'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const sourceResult = await tx.query(
        `SELECT ${eventProjection()}, ${ticketTypesProjection()}
         FROM events e WHERE e.id = $1 AND e.organizer_id = $2`,
        [id.data, req.user.id],
      );
      const source = sourceResult.rows[0];
      if (!source) throw httpError('Event not found.', 404);
      const start = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const startDate = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')} ${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}:00`;
      const created = await tx.query(
        `INSERT INTO events
          (organizer_id, title, event_type, description, city, venue, start_date, guest_count, capacity,
           budget, ticket_price, currency, cover_image_url, gallery_images, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, 'draft')
         RETURNING ${eventProjection('')}`,
        [
          req.user.id, `Copy of ${source.title}`.slice(0, 180), source.event_type, source.description,
          source.city, source.venue, startDate, source.guest_count, source.capacity, source.budget,
          source.ticket_price, source.currency,
          /^https?:\/\//i.test(source.cover_image_url || '') ? source.cover_image_url : '',
          JSON.stringify((Array.isArray(source.gallery_images) ? source.gallery_images : [])
            .filter((url) => /^https?:\/\//i.test(url))),
        ],
      );
      const sourceTicketTypes = Array.isArray(source.ticket_types) ? source.ticket_types : [];
      for (const ticket of sourceTicketTypes.filter((item) => item.status === 'active')) {
        await tx.query(
          `INSERT INTO event_ticket_types
            (event_id, name, description, price, capacity, sales_start, sales_end, status)
           VALUES ($1, $2, $3, $4, $5, NULL, NULL, 'active')`,
          [created.rows[0].id, ticket.name, ticket.description, ticket.price, ticket.capacity],
        );
      }
      const copiedTicketTypes = await tx.query(
        `SELECT id, name, description, price, capacity, sold_quantity, sales_start, sales_end, status
         FROM event_ticket_types WHERE event_id = $1 ORDER BY id`,
        [created.rows[0].id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'event.duplicated', NULL, 'draft', $3::jsonb)`,
        [created.rows[0].id, req.user.id, JSON.stringify({ sourceEventId: id.data })],
      );
      return { ...created.rows[0], ticket_types: copiedTicketTypes.rows };
    });
    return res.status(201).json({ success: true, data: mapEvent(result) });
  }));

  router.post('/:id/media', requirePermission('events.manage_own'), eventImageUpload, asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    if (!storage) return res.status(503).json({ error: 'Event image storage is not configured.' });
    const contentType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const validation = validateProfilePhoto(contentType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error.replace('Profile photos', 'Event images') });
    const owned = await database.query(
      'SELECT id, status, archived_at FROM events WHERE id = $1 AND organizer_id = $2',
      [id.data, req.user.id],
    );
    if (!owned.rows[0]) return res.status(404).json({ error: 'Event not found.' });
    if (owned.rows[0].archived_at) return res.status(409).json({ error: 'Archived events cannot receive images.' });
    if (['completed', 'cancelled'].includes(owned.rows[0].status)) return res.status(409).json({ error: 'Completed or cancelled events cannot receive images.' });
    const objectKey = createR2ObjectKey('event-media', id.data, contentType);
    await storage.putObject({ key: objectKey, body: req.body, contentType });
    try {
      const mediaId = await database.inTransaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO event_media (event_id, uploaded_by, original_name, content_type, file_size, object_key, sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [
            id.data, req.user.id, `event-image.${contentType === 'image/jpeg' ? 'jpg' : contentType.slice(6)}`,
            contentType, req.body.length, objectKey, createHash('sha256').update(req.body).digest('hex'),
          ],
        );
        const newId = Number(inserted.rows[0].id);
        const url = `/api/platform/events/${id.data}/media/${newId}`;
        await tx.query(
          `UPDATE events
           SET cover_image_url = CASE WHEN cover_image_url IS NULL OR cover_image_url = '' THEN $1 ELSE cover_image_url END,
               gallery_images = COALESCE(gallery_images, '[]'::jsonb) || $2::jsonb
           WHERE id = $3 AND organizer_id = $4`,
          [url, JSON.stringify([url]), id.data, req.user.id],
        );
        await tx.query(
          `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
           SELECT id, $2, 'event.media_uploaded', status, status, $3::jsonb
           FROM events WHERE id = $1 AND organizer_id = $2`,
          [id.data, req.user.id, JSON.stringify({ mediaId: newId, contentType, fileSize: req.body.length })],
        );
        return newId;
      });
      return res.status(201).json({
        success: true,
        data: { id: mediaId, url: `/api/platform/events/${id.data}/media/${mediaId}` },
      });
    } catch (error) {
      try {
        await storage.deleteObject({ key: objectKey });
      } catch {
        console.error('Failed to remove event image object after database save failed.');
      }
      throw error;
    }
  }));

  router.put('/:id/media/order', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    const parsed = z.object({
      imageUrls: z.array(z.string().trim().max(1000).url().or(z.string().trim().max(1000).regex(/^\/api\/platform\/events\/\d+\/media\/\d+$/))).max(12),
      coverImageUrl: z.string().trim().max(1000).url().or(z.string().trim().max(1000).regex(/^\/api\/platform\/events\/\d+\/media\/\d+$/)).or(z.literal('')),
    }).strict().safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    if (!parsed.success) return res.status(400).json({ error: 'The event image order is invalid.' });
    const result = await database.inTransaction(async (tx) => {
      const owned = await tx.query('SELECT id, archived_at FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE', [id.data, req.user.id]);
      if (!owned.rows[0]) throw httpError('Event not found.', 404);
      if (owned.rows[0].archived_at) throw httpError('Archived events cannot have their images changed.', 409);
      const urls = [...parsed.data.imageUrls, parsed.data.coverImageUrl].filter((value) => value.startsWith('/api/platform/events/'));
      for (const url of urls) {
        const match = /^\/api\/platform\/events\/(\d+)\/media\/(\d+)$/.exec(url);
        if (Number(match[1]) !== id.data) throw httpError('An event image does not belong to this event.', 400);
        const media = await tx.query(
          `SELECT em.id FROM event_media em JOIN events e ON e.id = em.event_id
           WHERE em.id = $1 AND em.event_id = $2 AND e.organizer_id = $3`,
          [Number(match[2]), id.data, req.user.id],
        );
        if (!media.rows[0]) throw httpError('An event image does not belong to this event.', 400);
      }
      await tx.query(
        `UPDATE events SET gallery_images = $1::jsonb, cover_image_url = NULLIF($2, '')
         WHERE id = $3 AND organizer_id = $4`,
        [JSON.stringify(parsed.data.imageUrls), parsed.data.coverImageUrl, id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         SELECT id, $2, 'event.media_reordered', status, status, $3::jsonb
         FROM events WHERE id = $1 AND organizer_id = $2`,
        [id.data, req.user.id, JSON.stringify({ imageCount: parsed.data.imageUrls.length })],
      );
    });
    return res.json({ success: true, data: { id: id.data, ...parsed.data } });
  }));

  router.get('/:id/media/:mediaId', requirePermission('events.view_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    const mediaId = eventIdSchema.safeParse(req.params.mediaId);
    if (!id.success || !mediaId.success) return res.status(400).json({ error: 'Event image ID is invalid.' });
    if (!storage) return res.status(503).json({ error: 'Event image storage is not configured.' });
    const result = await database.query(
      `SELECT em.object_key FROM event_media em
       JOIN events e ON e.id = em.event_id
       WHERE em.id = $1 AND em.event_id = $2 AND e.organizer_id = $3`,
      [mediaId.data, id.data, req.user.id],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Event image not found.' });
    const url = await storage.getReadUrl({
      key: result.rows[0].object_key,
      expiresIn: 300,
      contentDisposition: 'inline',
    });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.redirect(302, url);
  }));

  return router;
}
