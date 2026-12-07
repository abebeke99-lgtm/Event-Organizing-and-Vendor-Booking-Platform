import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { requirePermission } from '../middleware/rbac.js';
import { requirePlatformRole } from '../middleware/requirePlatformUser.js';
import { eventDetailsSchema, partialEventSchema, toMysqlDateTime } from '../lib/eventInput.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

const editableStatuses = new Set(['draft', 'pending_approval', 'rejected']);
const eventStatuses = ['all', 'upcoming', 'past', 'draft', 'drafts', 'cancelled'];
const servicesNeededSchema = z.array(z.string().trim().min(1).max(80)).max(20).default([]);
const customerEventSchema = eventDetailsSchema.extend({ servicesNeeded: servicesNeededSchema }).strict()
  .superRefine((event, context) => {
    if (event.endDate && Date.parse(event.endDate) <= Date.parse(event.startDate)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endDate'],
        message: 'Event end date must be after its start date.',
      });
    }
  });
const customerEventUpdateSchema = partialEventSchema.extend({ servicesNeeded: servicesNeededSchema.optional() }).strict();

const eventListQuerySchema = z.object({
  status: z.preprocess((value) => value === '' || value === undefined ? 'all' : value, z.enum(eventStatuses)),
  page: z.preprocess((value) => value === '' || value === undefined ? 1 : value, z.coerce.number().int().min(1).max(100000)),
  pageSize: z.preprocess((value) => value === '' || value === undefined ? 50 : value, z.coerce.number().int().min(1).max(50)),
}).strict();

const eventIdSchema = z.coerce.number().int().positive();

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function mapEvent(row) {
  return {
    id: Number(row.id),
    title: row.title,
    type: row.type,
    description: row.description || '',
    city: row.city || '',
    venue: row.venue || '',
    location: [row.venue, row.city].filter(Boolean).join(', '),
    startDate: row.start_date,
    endDate: row.end_date,
    guestCount: row.guest_count,
    budget: row.budget,
    capacity: row.capacity,
    coverImageUrl: row.cover_image_url || '',
    servicesNeeded: row.services_needed || [],
    notes: row.notes || '',
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
  };
}

function mapDate(value) {
  return value == null ? null : toMysqlDateTime(value);
}

function dateRangeIsValid(startDate, endDate) {
  return !startDate || !endDate || Date.parse(endDate) > Date.parse(startDate);
}

export function createPostgresCustomerEventsRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  const router = Router();

  router.use(requirePlatformRole('customer'), (req, _res, next) => {
    req.user = req.platformUser;
    next();
  });

  async function listEvents(req, res) {
    const parsed = eventListQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event filters are invalid.' });
    }

    const { page, pageSize } = parsed.data;
    const status = parsed.data.status === 'draft' ? 'drafts' : parsed.data.status;
    const userId = req.user.id;
    const offset = (page - 1) * pageSize;
    const filters = {
      all: 'TRUE',
      upcoming: "e.start_date >= CURRENT_TIMESTAMP AND e.status NOT IN ('cancelled', 'draft')",
      past: "e.start_date < CURRENT_TIMESTAMP AND e.status NOT IN ('cancelled', 'draft')",
      drafts: "e.status = 'draft'",
      cancelled: "e.status = 'cancelled'",
    };
    const [countResult, totalResult, listResult] = await Promise.all([
      database.query(
        `SELECT
           COUNT(*) FILTER (WHERE e.start_date >= CURRENT_TIMESTAMP AND e.status NOT IN ('cancelled', 'draft'))::int AS upcoming,
           COUNT(*) FILTER (WHERE e.start_date < CURRENT_TIMESTAMP AND e.status NOT IN ('cancelled', 'draft'))::int AS past,
           COUNT(*) FILTER (WHERE e.status = 'draft')::int AS drafts,
           COUNT(*) FILTER (WHERE e.status = 'cancelled')::int AS cancelled
         FROM events e
         WHERE e.organizer_id = $1`,
        [userId],
      ),
      database.query(
        `SELECT COUNT(*)::int AS total
         FROM events e
         WHERE e.organizer_id = $1 AND ${filters[status]}`,
        [userId],
      ),
      database.query(
        `SELECT e.id, e.title, e.event_type AS type, e.description, e.city, e.venue, e.start_date, e.end_date,
                e.guest_count, e.budget, e.capacity, e.cover_image_url, e.services_needed, e.notes,
                e.status, e.created_at,
                (SELECT COUNT(*)::int
                   FROM bookings b
                  WHERE b.event_id = e.id) AS booking_count
         FROM events e
         WHERE e.organizer_id = $1 AND ${filters[status]}
         ORDER BY e.start_date ASC, e.id DESC
         LIMIT $2 OFFSET $3`,
        [userId, pageSize, offset],
      ),
    ]);

    const total = Number(totalResult.rows[0]?.total || 0);
    return res.json({
      success: true,
      data: listResult.rows.map((row) => ({ ...mapEvent(row), bookingCount: Number(row.booking_count || 0) })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
      counts: Object.fromEntries(Object.entries(countResult.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
    });
  }

  router.get('/', requirePermission('events.view_own'), asyncHandler(listEvents));
  router.get('/mine', requirePermission('events.view_own'), asyncHandler(listEvents));

  router.post('/', requirePermission('events.create_own'), asyncHandler(async (req, res) => {
    const parsed = customerEventSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event details are invalid.' });
    }
    const event = parsed.data;
    if (!dateRangeIsValid(event.startDate, event.endDate)) {
      return res.status(400).json({ error: 'Event end date must be after its start date.' });
    }

    const result = await database.query(
      `INSERT INTO events
         (organizer_id, title, event_type, description, city, venue, start_date, end_date, guest_count,
          budget, capacity, cover_image_url, services_needed, notes, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, 'draft')
       RETURNING id, title, event_type AS type, description, city, venue, start_date, end_date, guest_count,
                 budget, capacity, cover_image_url, services_needed, notes, status, created_at`,
      [
        req.user.id,
        event.title,
        event.type,
        event.description,
        event.city,
        event.venue,
        mapDate(event.startDate),
        mapDate(event.endDate),
        event.guestCount,
        event.budget,
        event.capacity,
        event.coverImageUrl,
        JSON.stringify(event.servicesNeeded),
        event.notes,
      ],
    );
    return res.status(201).json({ success: true, data: mapEvent(result.rows[0]) });
  }));

  router.get('/:id', requirePermission('events.view_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });

    const eventResult = await database.query(
      `SELECT e.id, e.title, e.event_type AS type, e.description, e.city, e.venue, e.start_date, e.end_date,
              e.guest_count, e.budget, e.capacity, e.cover_image_url, e.services_needed, e.notes,
              e.status, e.created_at
       FROM events e
       WHERE e.id = $1 AND e.organizer_id = $2`,
      [id.data, req.user.id],
    );
    const event = eventResult.rows[0];
    if (!event) return res.status(404).json({ error: 'Event not found.' });

    const [bookingsResult, paymentResult, tasksResult, timelineResult] = await Promise.all([
      database.query(
        `SELECT b.id, b.status, b.quoted_amount, b.created_at, vp.business_name AS vendor_name,
                COALESCE(s.title, b.service_description, 'Service booking') AS service_name
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
         LEFT JOIN services s ON s.id = b.service_id
         WHERE e.id = $1 AND e.organizer_id = $2
         ORDER BY b.created_at DESC, b.id DESC`,
        [id.data, req.user.id],
      ),
      database.query(
        `SELECT p.currency,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('paid', 'succeeded', 'completed')), 0)::numeric(14,2) AS paid,
                COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('pending', 'processing')), 0)::numeric(14,2) AS pending
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE e.id = $1 AND e.organizer_id = $2
         GROUP BY p.currency
         ORDER BY p.currency`,
        [id.data, req.user.id],
      ),
      database.query(
        `SELECT t.id, t.title, t.details, t.due_at, t.status, t.created_at
         FROM event_vendor_tasks t
         JOIN events e ON e.id = t.event_id
         WHERE e.id = $1 AND e.organizer_id = $2
         ORDER BY t.due_at NULLS LAST, t.id DESC`,
        [id.data, req.user.id],
      ),
      database.query(
        `SELECT event_entry.id, event_entry.action, event_entry.reason, event_entry.created_at, event_entry.actor_name
         FROM (
           SELECT ('created-' || e.id::text) AS id, 'Event created' AS action, NULL::text AS reason,
                  e.created_at, NULL::text AS actor_name
           FROM events e
           WHERE e.id = $1 AND e.organizer_id = $2
           UNION ALL
           SELECT h.id::text, h.action, h.reason, h.created_at, u.full_name AS actor_name
           FROM event_history h
           JOIN events e ON e.id = h.event_id
           LEFT JOIN users u ON u.id = h.actor_id
           WHERE e.id = $1 AND e.organizer_id = $2
         ) event_entry
         ORDER BY event_entry.created_at DESC, event_entry.id DESC`,
        [id.data, req.user.id],
      ),
    ]);

    return res.json({
      success: true,
      data: {
        event: mapEvent(event),
        bookings: bookingsResult.rows,
        paymentSummary: paymentResult.rows.map((row) => ({
          currency: row.currency || 'USD',
          paid: Number(row.paid || 0),
          pending: Number(row.pending || 0),
        })),
        tasks: tasksResult.rows,
        timeline: timelineResult.rows,
      },
    });
  }));

  router.put('/:id', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const parsed = customerEventUpdateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Event details are invalid.' });
    }
    if (Object.keys(parsed.data).length === 0) {
      return res.status(400).json({ error: 'Provide at least one event field to update.' });
    }
    const patch = parsed.data;
    if (!dateRangeIsValid(patch.startDate, patch.endDate)) {
      return res.status(400).json({ error: 'Event end date must be after its start date.' });
    }

    const result = await database.inTransaction(async (tx) => {
      const currentResult = await tx.query(
        'SELECT id, status, start_date, end_date FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const current = currentResult.rows[0];
      if (!current) throw httpError('Event not found.', 404);
      if (!editableStatuses.has(current.status)) {
        throw httpError('This event can no longer be edited in its current status.', 409);
      }
      if (!dateRangeIsValid(patch.startDate ?? current.start_date, patch.endDate === undefined ? current.end_date : patch.endDate)) {
        throw httpError('Event end date must be after its start date.', 400);
      }

      const fields = [
        ['title', 'title'],
        ['type', 'event_type'],
        ['description', 'description'],
        ['city', 'city'],
        ['venue', 'venue'],
        ['startDate', 'start_date', mapDate],
        ['endDate', 'end_date', mapDate],
        ['guestCount', 'guest_count'],
        ['budget', 'budget'],
        ['capacity', 'capacity'],
        ['coverImageUrl', 'cover_image_url'],
        ['servicesNeeded', 'services_needed', JSON.stringify],
        ['notes', 'notes'],
      ];
      const updates = fields.filter(([key]) => Object.hasOwn(patch, key));
      const values = updates.map(([key, , transform]) => transform ? transform(patch[key]) : patch[key]);
      const assignments = updates.map(([, column], index) => `${column} = $${index + 1}${column === 'services_needed' ? '::jsonb' : ''}`);
      values.push(id.data, req.user.id);
      const updatedResult = await tx.query(
        `UPDATE events
         SET ${assignments.join(', ')}
         WHERE id = $${values.length - 1} AND organizer_id = $${values.length}
         RETURNING id, title, event_type AS type, description, city, venue, start_date, end_date, guest_count,
                   budget, capacity, cover_image_url, services_needed, notes, status, created_at`,
        values,
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, details)
         SELECT e.id, $3, 'event.updated', e.status, e.status, $4::jsonb
         FROM events e
         WHERE e.id = $1 AND e.organizer_id = $2`,
        [id.data, req.user.id, req.user.id, JSON.stringify({ fields: updates.map(([key]) => key) })],
      );
      return updatedResult.rows[0];
    });
    return res.json({ success: true, data: mapEvent(result) });
  }));

  router.post('/:id/cancel', requirePermission('events.manage_own'), asyncHandler(async (req, res) => {
    const id = eventIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const parsed = z.object({ reason: z.string().trim().min(5).max(500) }).strict()
      .safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Cancellation reason must be between 5 and 500 characters.' });

    await database.inTransaction(async (tx) => {
      const eventResult = await tx.query(
        'SELECT id, status FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const event = eventResult.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (event.status === 'cancelled') throw httpError('This event is already cancelled.', 409);
      if (event.status === 'completed' || event.status === 'past') {
        throw httpError('Past events cannot be cancelled.', 409);
      }

      const bookingResult = await tx.query(
        `SELECT COUNT(*)::int AS total
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         WHERE e.id = $1 AND e.organizer_id = $2
           AND b.status IN ('accepted', 'confirmed', 'in_progress')`,
        [id.data, req.user.id],
      );
      if (Number(bookingResult.rows[0]?.total || 0)) {
        throw httpError('Cancel or resolve active bookings before cancelling this event.', 409);
      }

      await tx.query(
        `UPDATE events
         SET status = 'cancelled'
         WHERE id = $1 AND organizer_id = $2`,
        [id.data, req.user.id],
      );
      await tx.query(
        `INSERT INTO event_history (event_id, actor_id, action, from_status, to_status, reason, details)
         SELECT e.id, $3, 'event.cancelled', e.status, 'cancelled', $4, $5::jsonb
         FROM events e
         WHERE e.id = $1 AND e.organizer_id = $2`,
        [id.data, req.user.id, req.user.id, parsed.data.reason, JSON.stringify({ reason: parsed.data.reason })],
      );
    });

    return res.json({ success: true, data: { id: id.data, status: 'cancelled' } });
  }));

  return router;
}
