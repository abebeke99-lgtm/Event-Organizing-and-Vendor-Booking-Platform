import { randomBytes, randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { mapDatabaseEvent } from '../lib/eventCatalog.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';

const publicEventStatuses = ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'];
const eventIdSchema = z.coerce.number().int().positive();
const ticketBookingSchema = z.object({
  eventId: eventIdSchema,
  ticketTypeId: eventIdSchema,
  quantity: z.coerce.number().int().min(1).max(10),
  idempotencyKey: z.string().uuid().optional(),
}).strict();
const contactSchema = z.object({
  message: z.string().trim().min(10).max(2000),
}).strict();

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function requireCustomer(req, res, next) {
  if (req.platformUser?.role !== 'customer') {
    return res.status(403).json({ error: 'Customer access is required.' });
  }
  return next();
}

function mapTicketBooking(row) {
  return {
    id: Number(row.id),
    reference: row.booking_reference,
    eventId: Number(row.event_id),
    eventTitle: row.event_title,
    startDate: row.start_date,
    location: [row.venue, row.city].filter(Boolean).join(', '),
    ticketName: row.ticket_name,
    quantity: Number(row.quantity),
    unitPrice: Number(row.unit_price),
    totalAmount: Number(row.total_amount),
    paymentStatus: row.payment_status,
    bookingStatus: row.booking_status,
    createdAt: row.created_at,
  };
}

function eventSelect(where) {
  return `SELECT e.id, e.title, e.event_type, e.description, e.notes, e.city, e.venue,
                 e.cover_image_url, e.gallery_images, e.start_date, e.end_date, e.budget,
                 e.capacity, e.status, e.published_at, e.created_at, u.full_name AS organizer_name,
                 e.is_featured,
                 COALESCE((SELECT SUM(etb.quantity) FROM event_ticket_bookings etb
                   WHERE etb.event_id = e.id AND etb.booking_status = 'confirmed'), 0) AS popularity_count,
                 ticket_totals.starting_price, COALESCE(ticket_totals.available_quantity, 0) AS available_quantity,
                 COALESCE(ticket_totals.free_available_quantity, 0) AS free_available_quantity
          FROM events e
          JOIN users u ON u.id = e.organizer_id
          LEFT JOIN (
            SELECT tt.event_id,
                   MIN(CASE WHEN (tt.sales_start IS NULL OR tt.sales_start <= NOW())
                             AND (tt.sales_end IS NULL OR tt.sales_end >= NOW()) THEN tt.price END) AS starting_price,
                   SUM(CASE WHEN (tt.sales_start IS NULL OR tt.sales_start <= NOW())
                             AND (tt.sales_end IS NULL OR tt.sales_end >= NOW())
                             THEN GREATEST(tt.capacity - tt.sold_quantity - COALESCE(reserved.quantity, 0), 0)
                             ELSE 0 END) AS available_quantity,
                   SUM(CASE WHEN tt.price = 0
                             AND (tt.sales_start IS NULL OR tt.sales_start <= NOW())
                             AND (tt.sales_end IS NULL OR tt.sales_end >= NOW())
                             THEN GREATEST(tt.capacity - tt.sold_quantity - COALESCE(reserved.quantity, 0), 0)
                             ELSE 0 END) AS free_available_quantity
            FROM event_ticket_types tt
            LEFT JOIN (
              SELECT ticket_type_id, SUM(quantity) AS quantity
              FROM event_ticket_bookings
              WHERE booking_status = 'pending_payment'
                AND created_at >= NOW() - INTERVAL '15 minutes'
              GROUP BY ticket_type_id
            ) reserved ON reserved.ticket_type_id = tt.id
            WHERE tt.status = 'active'
            GROUP BY tt.event_id
          ) ticket_totals ON ticket_totals.event_id = e.id
          WHERE ${where}`;
}

export function createPostgresEventTicketsRouter({ database: databaseInput }) {
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/events/:eventId/tickets', asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const rows = await database.query(
      `SELECT tt.id, tt.name, tt.description, tt.price, tt.capacity, tt.sold_quantity,
              tt.sales_start, tt.sales_end,
              GREATEST(tt.capacity - tt.sold_quantity - COALESCE(reserved.quantity, 0), 0)::int AS available_quantity
       FROM event_ticket_types tt
       JOIN events e ON e.id = tt.event_id
       LEFT JOIN (
         SELECT ticket_type_id, SUM(quantity) AS quantity
         FROM event_ticket_bookings
         WHERE booking_status = 'pending_payment'
           AND created_at >= NOW() - INTERVAL '15 minutes'
         GROUP BY ticket_type_id
       ) reserved ON reserved.ticket_type_id = tt.id
       WHERE e.id = $1
         AND e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
         AND tt.status = 'active'
         AND (tt.sales_start IS NULL OR tt.sales_start <= NOW())
         AND (tt.sales_end IS NULL OR tt.sales_end >= NOW())
       ORDER BY tt.price, tt.id`,
      [eventId.data],
    );
    const event = await database.query(
      `SELECT id FROM events
       WHERE id = $1 AND status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')`,
      [eventId.data],
    );
    if (!event.rows[0]) return res.status(404).json({ error: 'Event not found.' });
    return res.json({
      data: rows.rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        description: row.description || '',
        price: Number(row.price),
        capacity: Number(row.capacity),
        soldQuantity: Number(row.sold_quantity),
        availableQuantity: Number(row.available_quantity),
        salesStart: row.sales_start || null,
        salesEnd: row.sales_end || null,
      })),
    });
  }));

  router.get('/events/:eventId/related', asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const rows = await database.query(
      `${eventSelect(`e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
        AND e.id <> $1 AND e.event_type = (
          SELECT event_type FROM events WHERE id = $1
        )`)}
       ORDER BY e.start_date ASC, e.id DESC LIMIT 6`,
      [eventId.data],
    );
    return res.json({ data: rows.rows.map(mapDatabaseEvent) });
  }));

  router.get('/events/:eventId', asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    const result = await database.query(
      `${eventSelect(`e.id = $1 AND (
        e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
        OR (e.status = 'completed' AND e.published_at IS NOT NULL)
      )`)}`,
      [eventId.data],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Event not found.' });
    return res.json({ data: mapDatabaseEvent(result.rows[0]) });
  }));

  router.post('/events/:eventId/contact', requirePlatformUser, requireCustomer, asyncHandler(async (req, res) => {
    const eventId = eventIdSchema.safeParse(req.params.eventId);
    const parsed = contactSchema.safeParse(req.body || {});
    if (!eventId.success) return res.status(400).json({ error: 'Event ID must be a positive integer.' });
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message is invalid.' });
    const event = await database.query(
      `SELECT id, organizer_id, title FROM events
       WHERE id = $1 AND status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')`,
      [eventId.data],
    );
    if (!event.rows[0]) return res.status(404).json({ error: 'Event not found.' });
    if (Number(event.rows[0].organizer_id) === Number(req.platformUser.id)) {
      return res.status(400).json({ error: 'You cannot contact yourself about your own event.' });
    }
    await database.inTransaction(async (tx) => {
      const notification = await tx.query(
        `INSERT INTO notifications
          (user_id, title, message, notification_type, related_entity_type, related_entity_id,
           idempotency_key, delivery_channel, delivery_status)
         VALUES ($1, $2, $3, 'event_message', 'event', $4, $5, 'in_app', 'delivered')
         RETURNING id`,
        [
          event.rows[0].organizer_id,
          `Question about ${event.rows[0].title}`,
          parsed.data.message,
          String(eventId.data),
          `event-contact:${eventId.data}:${req.platformUser.id}:${randomUUID()}`,
        ],
      );
      await tx.query(
        `INSERT INTO notification_history (notification_id, actor_id, action, details)
         VALUES ($1, $2, 'created', $3::jsonb)`,
        [notification.rows[0].id, req.platformUser.id, JSON.stringify({ source: 'event_contact' })],
      );
    });
    return res.json({ success: true });
  }));

  router.get('/ticket-bookings/mine', requirePlatformUser, requireCustomer, asyncHandler(async (req, res) => {
    const bookings = await database.query(
      `SELECT b.id, b.booking_reference, b.quantity, b.unit_price, b.total_amount,
              b.payment_status, b.booking_status, b.created_at, b.event_id,
              e.title AS event_title, e.start_date, e.city, e.venue, tt.name AS ticket_name
       FROM event_ticket_bookings b
       JOIN events e ON e.id = b.event_id
       JOIN event_ticket_types tt ON tt.id = b.ticket_type_id
       WHERE b.customer_id = $1
       ORDER BY b.created_at DESC, b.id DESC`,
      [req.platformUser.id],
    );
    return res.json({ data: bookings.rows.map(mapTicketBooking) });
  }));

  router.post('/ticket-bookings', requirePlatformUser, requireCustomer, asyncHandler(async (req, res) => {
    const parsed = ticketBookingSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ticket booking.' });
    const { eventId, ticketTypeId, quantity, idempotencyKey } = parsed.data;
    const bookingId = await database.inTransaction(async (tx) => {
      if (idempotencyKey) {
        const existing = await tx.query(
          'SELECT id, customer_id FROM event_ticket_bookings WHERE idempotency_key = $1',
          [idempotencyKey],
        );
        if (existing.rows[0]) {
          if (Number(existing.rows[0].customer_id) !== Number(req.platformUser.id)) {
            throw httpError('Booking key already used.', 409);
          }
          return Number(existing.rows[0].id);
        }
      }

      const eventResult = await tx.query(
        `SELECT id, status, start_date, capacity
         FROM events WHERE id = $1 FOR UPDATE`,
        [eventId],
      );
      const event = eventResult.rows[0];
      if (!event) throw httpError('Event not found.', 404);
      if (!publicEventStatuses.includes(event.status) || new Date(event.start_date).getTime() <= Date.now()) {
        throw httpError('This event is not accepting ticket bookings.', 409);
      }

      const ticketResult = await tx.query(
        `SELECT id, name, price, capacity, sold_quantity
         FROM event_ticket_types
         WHERE id = $1 AND event_id = $2 AND status = 'active'
           AND (sales_start IS NULL OR sales_start <= NOW())
           AND (sales_end IS NULL OR sales_end >= NOW())
         FOR UPDATE`,
        [ticketTypeId, eventId],
      );
      const ticket = ticketResult.rows[0];
      if (!ticket) throw httpError('Ticket type is unavailable.', 404);

      const reserved = await tx.query(
        `SELECT COALESCE(SUM(quantity), 0)::int AS quantity
         FROM event_ticket_bookings
         WHERE ticket_type_id = $1 AND booking_status = 'pending_payment'
           AND created_at >= NOW() - INTERVAL '15 minutes'`,
        [ticketTypeId],
      );
      if (Number(ticket.capacity) - Number(ticket.sold_quantity) - Number(reserved.rows[0]?.quantity || 0) < quantity) {
        throw httpError('Not enough tickets are available.', 409);
      }

      if (event.capacity !== null) {
        const eventInventory = await tx.query(
          `SELECT COALESCE(SUM(tt.sold_quantity), 0)::int AS sold,
                  COALESCE(SUM(reserved.quantity), 0)::int AS reserved
           FROM event_ticket_types tt
           LEFT JOIN (
             SELECT ticket_type_id, SUM(quantity)::int AS quantity
             FROM event_ticket_bookings
             WHERE booking_status = 'pending_payment'
               AND created_at >= NOW() - INTERVAL '15 minutes'
             GROUP BY ticket_type_id
           ) reserved ON reserved.ticket_type_id = tt.id
           WHERE tt.event_id = $1 AND tt.status = 'active'`,
          [eventId],
        );
        if (Number(eventInventory.rows[0]?.sold || 0)
          + Number(eventInventory.rows[0]?.reserved || 0) + quantity > Number(event.capacity)) {
          throw httpError('The event capacity has been reached.', 409);
        }
      }

      const unitPrice = Number(ticket.price);
      const totalAmount = Number((unitPrice * quantity).toFixed(2));
      const isFreeRegistration = unitPrice === 0;
      if (isFreeRegistration) {
        const existingFreeRegistration = await tx.query(
          `SELECT id FROM event_ticket_bookings
           WHERE customer_id = $1 AND event_id = $2 AND unit_price = 0
             AND booking_status = 'confirmed'
           LIMIT 1 FOR UPDATE`,
          [req.platformUser.id, eventId],
        );
        if (existingFreeRegistration.rows[0]) {
          throw httpError('You are already registered for this free event.', 409);
        }
      }

      const reference = `EVT-${randomBytes(6).toString('hex').toUpperCase()}`;
      const inserted = await tx.query(
        `INSERT INTO event_ticket_bookings
          (booking_reference, idempotency_key, event_id, ticket_type_id, customer_id,
           quantity, unit_price, total_amount, payment_status, booking_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id`,
        [
          reference, idempotencyKey || null, eventId, ticketTypeId, req.platformUser.id,
          quantity, unitPrice, totalAmount,
          isFreeRegistration ? 'paid' : 'pending',
          isFreeRegistration ? 'confirmed' : 'pending_payment',
        ],
      );
      if (isFreeRegistration) {
        const inventoryUpdate = await tx.query(
          `UPDATE event_ticket_types
           SET sold_quantity = sold_quantity + $1, updated_at = CURRENT_TIMESTAMP
           WHERE id = $2 AND event_id = $3 AND sold_quantity + $1 <= capacity
           RETURNING id`,
          [quantity, ticketTypeId, eventId],
        );
        if (!inventoryUpdate.rows[0]) throw httpError('Not enough tickets are available.', 409);
      }
      return Number(inserted.rows[0].id);
    });

    const booking = await database.query(
      `SELECT b.id, b.booking_reference, b.quantity, b.unit_price, b.total_amount,
              b.payment_status, b.booking_status, b.created_at, b.event_id,
              e.title AS event_title, e.start_date, e.city, e.venue, tt.name AS ticket_name
       FROM event_ticket_bookings b
       JOIN events e ON e.id = b.event_id
       JOIN event_ticket_types tt ON tt.id = b.ticket_type_id
       WHERE b.id = $1 AND b.customer_id = $2`,
      [bookingId, req.platformUser.id],
    );
    return res.status(201).json({ data: mapTicketBooking(booking.rows[0]) });
  }));

  router.patch('/ticket-bookings/:id/cancel', requirePlatformUser, requireCustomer, asyncHandler(async (req, res) => {
    const bookingId = eventIdSchema.safeParse(req.params.id);
    if (!bookingId.success) return res.status(400).json({ error: 'Booking ID must be a positive integer.' });
    const result = await database.inTransaction(async (tx) => {
      const selected = await tx.query(
        `SELECT b.id, b.event_id, b.ticket_type_id, b.quantity, b.unit_price,
                b.booking_status, b.payment_status, e.start_date, a.checked_in_at
         FROM event_ticket_bookings b
         JOIN events e ON e.id = b.event_id
         LEFT JOIN event_ticket_attendance a ON a.booking_id = b.id
         WHERE b.id = $1 AND b.customer_id = $2
         FOR UPDATE OF b`,
        [bookingId.data, req.platformUser.id],
      );
      const booking = selected.rows[0];
      if (!booking) throw httpError('Booking not found.', 404);
      const pendingReservation = booking.booking_status === 'pending_payment' && booking.payment_status === 'pending';
      const freeRegistration = Number(booking.unit_price) === 0
        && booking.booking_status === 'confirmed'
        && booking.payment_status === 'paid'
        && !booking.checked_in_at
        && new Date(booking.start_date).getTime() > Date.now();
      if (!pendingReservation && !freeRegistration) {
        throw httpError('This booking can no longer be cancelled online.', 409);
      }
      const updated = await tx.query(
        `UPDATE event_ticket_bookings SET booking_status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND customer_id = $2 AND booking_status = $3
         RETURNING id`,
        [booking.id, req.platformUser.id, booking.booking_status],
      );
      if (!updated.rows[0]) throw httpError('This booking can no longer be cancelled online.', 409);
      if (freeRegistration) {
        await tx.query(
          `UPDATE event_ticket_types
           SET sold_quantity = GREATEST(0, sold_quantity - $1), updated_at = CURRENT_TIMESTAMP
           WHERE id = $2 AND event_id = $3`,
          [booking.quantity, booking.ticket_type_id, booking.event_id],
        );
      }
      return { id: Number(booking.id), bookingStatus: 'cancelled' };
    });
    return res.json({ success: true, data: result });
  }));

  return router;
}
