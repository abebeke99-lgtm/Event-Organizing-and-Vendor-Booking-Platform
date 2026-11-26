import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { hashToken } from '../lib/authFlow.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { sendNotificationEmail } from '../lib/notificationService.js';

const idSchema = z.coerce.number().int().positive();
const guestInputSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  phone: z.string().trim().max(32).optional().default(''),
  invitedPartySize: z.coerce.number().int().min(1).max(20).default(1),
  notes: z.string().trim().max(1000).optional().default(''),
  dietaryRequirements: z.string().trim().max(500).optional().default(''),
}).strict();
const guestUpdateSchema = guestInputSchema.omit({ email: true }).partial().strict();
const rsvpSchema = z.object({
  status: z.enum(['attending', 'declined']),
  attendingPartySize: z.coerce.number().int().min(1).max(20).optional(),
}).strict().superRefine((value, context) => {
  if (value.status === 'attending' && value.attendingPartySize === undefined) {
    context.addIssue({ code: 'custom', path: ['attendingPartySize'], message: 'Enter the number of attendees.' });
  }
});

const guestColumns = `id, event_id, full_name, email, phone, invited_party_size,
  attending_party_size, rsvp_status, invitation_delivery_status, invited_at,
  responded_at, notes, dietary_requirements, created_at, updated_at`;

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function guestResponse(row) {
  return {
    id: Number(row.id),
    eventId: Number(row.event_id),
    fullName: row.full_name,
    email: row.email,
    phone: row.phone || '',
    invitedPartySize: Number(row.invited_party_size),
    attendingPartySize: row.attending_party_size === null ? null : Number(row.attending_party_size),
    status: row.rsvp_status,
    invitationDeliveryStatus: row.invitation_delivery_status,
    invitedAt: row.invited_at,
    respondedAt: row.responded_at,
    notes: row.notes,
    dietaryRequirements: row.dietary_requirements,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ownedEvent(database, organizerId, eventId) {
  const result = await database.query(
    `SELECT id, organizer_id, title, start_date, city, venue, status
     FROM events WHERE id = $1 AND organizer_id = $2 LIMIT 1`,
    [eventId, organizerId],
  );
  return result.rows[0] || null;
}

async function writeAudit(database, req, { actorId, action, eventId, guestId, details = {} }) {
  await database.query(
    `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
     VALUES ($1, $2, 'event_guest', $3, $4::jsonb, $5, $6)`,
    [actorId, action, String(guestId || eventId), JSON.stringify({ eventId, ...details }), req.ip || null, req.requestId || null],
  );
}

function buildRsvpUrl(frontendUrl, token) {
  if (!frontendUrl) throw new Error('Frontend URL is not configured for guest invitations.');
  const url = new URL(`/rsvp/${token}`, frontendUrl);
  if (!['http:', 'https:'].includes(url.protocol)
    || (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')
    || url.username || url.password) {
    throw new Error('Frontend URL is invalid for guest invitations.');
  }
  return url.href;
}

async function sendInvitation({ database, emailSender, frontendUrl, req, guest, event, token }) {
  try {
    const rsvpUrl = buildRsvpUrl(frontendUrl, token);
    await emailSender({
      email: guest.email,
      title: `Invitation: ${event.title}`,
      message: [
        `Hello ${guest.full_name},`,
        '',
        `You are invited to ${event.title}.`,
        `Date: ${new Date(event.start_date).toLocaleString('en-ET', { timeZone: 'Africa/Addis_Ababa' })}`,
        `Location: ${[event.venue, event.city].filter(Boolean).join(', ') || 'To be confirmed'}`,
        `Invited party size: ${guest.invited_party_size}`,
        '',
        `Respond to this invitation: ${rsvpUrl}`,
      ].join('\n'),
    });
    await database.query(
      `UPDATE event_guests SET invitation_delivery_status = 'sent', invited_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND organizer_id = $2 AND deleted_at IS NULL`,
      [guest.id, req.platformUser.id],
    );
    return { status: 'sent' };
  } catch (error) {
    await database.query(
      `UPDATE event_guests SET invitation_delivery_status = 'failed', updated_at = NOW()
       WHERE id = $1 AND organizer_id = $2 AND deleted_at IS NULL`,
      [guest.id, req.platformUser.id],
    );
    console.error('Event guest invitation email delivery failed.', {
      requestId: req.requestId,
      errorCode: typeof error?.code === 'string' ? error.code : 'UNCLASSIFIED',
    });
    return { status: 'failed' };
  }
}

export function createPostgresEventGuestsRouter({
  database,
  emailSender = sendNotificationEmail,
  frontendUrl = process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
} = {}) {
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/events/:eventId/guests', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'A valid event ID is required.' });
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const result = await database.query(
      `SELECT ${guestColumns} FROM event_guests
       WHERE event_id = $1 AND organizer_id = $2 AND deleted_at IS NULL
       ORDER BY created_at DESC, id DESC`,
      [eventId.data, req.platformUser.id],
    );
    const summaryResult = await database.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE rsvp_status = 'invited')::int AS invited,
              COUNT(*) FILTER (WHERE rsvp_status = 'attending')::int AS attending,
              COUNT(*) FILTER (WHERE rsvp_status = 'declined')::int AS declined,
              COALESCE(SUM(attending_party_size) FILTER (WHERE rsvp_status = 'attending'), 0)::int AS attendee_count
       FROM event_guests WHERE event_id = $1 AND organizer_id = $2 AND deleted_at IS NULL`,
      [eventId.data, req.platformUser.id],
    );
    return res.json({
      data: {
        event: { id: Number(event.id), title: event.title, startDate: event.start_date },
        guests: result.rows.map(guestResponse),
        summary: Object.fromEntries(Object.entries(summaryResult.rows[0] || {})
          .map(([key, value]) => [key, Number(value || 0)])),
      },
    });
  }));

  router.post('/events/:eventId/guests', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const parsed = guestInputSchema.safeParse(req.body || {});
    if (!eventId.success) return res.status(400).json({ error: 'A valid event ID is required.' });
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid guest.' });
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (['cancelled', 'completed'].includes(event.status) || new Date(event.start_date).getTime() <= Date.now()) {
      return res.status(409).json({ error: 'Guests cannot be invited to an event that has already started or ended.' });
    }

    const token = randomBytes(32).toString('hex');
    let guest;
    try {
      guest = await database.inTransaction(async (transaction) => {
        const inserted = await transaction.query(
          `INSERT INTO event_guests
             (event_id, organizer_id, full_name, email, phone, invited_party_size,
              invitation_token_hash, invitation_expires_at, notes, dietary_requirements)
           VALUES ($1, $2, $3, $4, $5, $6, $7, GREATEST($8::timestamptz, NOW() + INTERVAL '30 days'), $9, $10)
           RETURNING ${guestColumns}`,
          [
            eventId.data, req.platformUser.id, parsed.data.fullName, parsed.data.email,
            parsed.data.phone || null, parsed.data.invitedPartySize, hashToken(token),
            new Date(new Date(event.start_date).getTime() + 24 * 60 * 60 * 1000).toISOString(),
            parsed.data.notes, parsed.data.dietaryRequirements,
          ],
        );
        const createdGuest = inserted.rows[0];
        if (!createdGuest) throw new Error('Guest invitation insert returned no record.');
        await writeAudit(transaction, req, {
          actorId: req.platformUser.id,
          action: 'event_guest.created',
          eventId: eventId.data,
          guestId: createdGuest.id,
          details: { invitedPartySize: Number(createdGuest.invited_party_size) },
        });
        return createdGuest;
      });
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'A guest with this email is already on the event list.' });
      throw error;
    }
    const delivery = await sendInvitation({ database, emailSender, frontendUrl, req, guest, event, token });
    const saved = await database.query(
      `SELECT ${guestColumns} FROM event_guests
       WHERE id = $1 AND organizer_id = $2 AND deleted_at IS NULL`,
      [guest.id, req.platformUser.id],
    );
    return res.status(201).json({
      data: guestResponse(saved.rows[0] || { ...guest, invitation_delivery_status: delivery.status }),
      warning: delivery.status === 'failed' ? 'Guest was saved, but the invitation email could not be delivered. Retry the invitation.' : null,
    });
  }));

  router.patch('/events/:eventId/guests/:guestId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const guestId = idSchema.safeParse(req.params.guestId);
    const parsed = guestUpdateSchema.safeParse(req.body || {});
    if (!eventId.success || !guestId.success || !parsed.success || !Object.keys(parsed.data).length) {
      return res.status(400).json({ error: parsed.success ? 'A valid event, guest, and update are required.' : parsed.error.issues[0]?.message || 'Invalid guest update.' });
    }
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const fields = {
      fullName: 'full_name',
      phone: 'phone',
      invitedPartySize: 'invited_party_size',
      notes: 'notes',
      dietaryRequirements: 'dietary_requirements',
    };
    const entries = Object.entries(parsed.data);
    if (entries.some(([key]) => !fields[key])) return res.status(400).json({ error: 'Invalid guest update.' });
    const values = entries.map(([key, value]) => value === '' && key === 'phone' ? null : value);
    const assignments = entries.map(([key], index) => `${fields[key]} = $${index + 1}`);
    const idIndex = values.length + 1;
    values.push(guestId.data, eventId.data, req.platformUser.id);
    let updated;
    try {
      updated = await database.inTransaction(async (transaction) => {
        const result = await transaction.query(
          `UPDATE event_guests SET ${assignments.join(', ')}, updated_at = NOW()
           WHERE id = $${idIndex} AND event_id = $${idIndex + 1}
             AND organizer_id = $${idIndex + 2} AND deleted_at IS NULL
           RETURNING ${guestColumns}`,
          values,
        );
        if (!result.rows[0]) return null;
        await writeAudit(transaction, req, {
          actorId: req.platformUser.id, action: 'event_guest.updated',
          eventId: eventId.data, guestId: guestId.data, details: { fields: entries.map(([key]) => key) },
        });
        return result.rows[0];
      });
    } catch (error) {
      if (error.code === '23514' && entries.some(([key]) => key === 'invitedPartySize')) {
        return res.status(409).json({ error: 'Invited party size cannot be lower than confirmed attendees.' });
      }
      throw error;
    }
    if (!updated) return res.status(404).json({ error: 'Guest not found.' });
    return res.json({ data: guestResponse(updated) });
  }));

  router.post('/events/:eventId/guests/:guestId/resend', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const guestId = idSchema.safeParse(req.params.guestId);
    if (!eventId.success || !guestId.success) return res.status(400).json({ error: 'A valid event and guest ID are required.' });
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (['cancelled', 'completed'].includes(event.status) || new Date(event.start_date).getTime() <= Date.now()) {
      return res.status(409).json({ error: 'An invitation cannot be sent for an event that has already started or ended.' });
    }
    const token = randomBytes(32).toString('hex');
    const guest = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE event_guests
         SET invitation_token_hash = $1,
             invitation_expires_at = GREATEST($2::timestamptz, NOW() + INTERVAL '30 days'),
             invitation_delivery_status = 'pending', updated_at = NOW()
         WHERE id = $3 AND event_id = $4 AND organizer_id = $5 AND deleted_at IS NULL
         RETURNING ${guestColumns}`,
        [
          hashToken(token),
          new Date(new Date(event.start_date).getTime() + 24 * 60 * 60 * 1000).toISOString(),
          guestId.data, eventId.data, req.platformUser.id,
        ],
      );
      const updatedGuest = result.rows[0];
      if (!updatedGuest) return null;
      await writeAudit(transaction, req, {
        actorId: req.platformUser.id, action: 'event_guest.invitation_resent',
        eventId: eventId.data, guestId: guestId.data,
      });
      return updatedGuest;
    });
    if (!guest) return res.status(404).json({ error: 'Guest not found.' });
    const delivery = await sendInvitation({ database, emailSender, frontendUrl, req, guest, event, token });
    const saved = await database.query(
      `SELECT ${guestColumns} FROM event_guests
       WHERE id = $1 AND organizer_id = $2 AND deleted_at IS NULL`,
      [guestId.data, req.platformUser.id],
    );
    return res.json({
      data: guestResponse(saved.rows[0] || { ...guest, invitation_delivery_status: delivery.status }),
      warning: delivery.status === 'failed' ? 'The invitation email could not be delivered. Retry after checking email configuration.' : null,
    });
  }));

  router.delete('/events/:eventId/guests/:guestId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const guestId = idSchema.safeParse(req.params.guestId);
    if (!eventId.success || !guestId.success) return res.status(400).json({ error: 'A valid event and guest ID are required.' });
    const removed = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE event_guests SET deleted_at = NOW(), updated_at = NOW()
         WHERE id = $1 AND event_id = $2 AND organizer_id = $3 AND deleted_at IS NULL
         RETURNING id`,
        [guestId.data, eventId.data, req.platformUser.id],
      );
      if (!result.rows[0]) return false;
      await writeAudit(transaction, req, {
        actorId: req.platformUser.id, action: 'event_guest.removed',
        eventId: eventId.data, guestId: guestId.data,
      });
      return true;
    });
    if (!removed) return res.status(404).json({ error: 'Guest not found.' });
    return res.status(204).end();
  }));

  return router;
}

export function createPublicGuestRsvpRouter({ database } = {}) {
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many RSVP attempts. Please try again later.' },
  });

  router.get('/rsvp/:token', limiter, asyncHandler(async (req, res) => {
    const token = z.string().regex(/^[a-f0-9]{64}$/i).safeParse(req.params.token);
    if (!token.success) return res.status(404).json({ error: 'Invitation not found or expired.' });
    const result = await database.query(
      `SELECT g.full_name, g.invited_party_size, g.attending_party_size, g.rsvp_status,
              e.title AS event_title, e.start_date, e.city, e.venue
       FROM event_guests g JOIN events e ON e.id = g.event_id
       WHERE g.invitation_token_hash = $1 AND g.deleted_at IS NULL
         AND g.invitation_expires_at > NOW() AND e.start_date > NOW()
         AND e.status NOT IN ('cancelled', 'completed')
       LIMIT 1`,
      [hashToken(token.data)],
    );
    const guest = result.rows[0];
    if (!guest) return res.status(404).json({ error: 'Invitation not found or expired.' });
    return res.json({ data: {
      guestName: guest.full_name,
      invitedPartySize: Number(guest.invited_party_size),
      attendingPartySize: guest.attending_party_size === null ? null : Number(guest.attending_party_size),
      status: guest.rsvp_status,
      event: {
        title: guest.event_title,
        startDate: guest.start_date,
        city: guest.city,
        venue: guest.venue,
      },
    } });
  }));

  router.put('/rsvp/:token', limiter, asyncHandler(async (req, res) => {
    const token = z.string().regex(/^[a-f0-9]{64}$/i).safeParse(req.params.token);
    const parsed = rsvpSchema.safeParse(req.body || {});
    if (!token.success) return res.status(404).json({ error: 'Invitation not found or expired.' });
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid RSVP.' });
    const response = await database.inTransaction(async (transaction) => {
      const found = await transaction.query(
        `SELECT g.id, g.event_id, g.organizer_id, g.full_name, g.rsvp_status,
                g.invited_party_size, e.title AS event_title
         FROM event_guests g JOIN events e ON e.id = g.event_id
         WHERE g.invitation_token_hash = $1 AND g.deleted_at IS NULL
           AND g.invitation_expires_at > NOW() AND e.start_date > NOW()
           AND e.status NOT IN ('cancelled', 'completed')
         FOR UPDATE OF g, e`,
        [hashToken(token.data)],
      );
      const guest = found.rows[0];
      if (!guest) return null;
      if (parsed.data.status === 'attending'
        && parsed.data.attendingPartySize > Number(guest.invited_party_size)) return { invalidPartySize: true };
      const attendingPartySize = parsed.data.status === 'attending' ? parsed.data.attendingPartySize : 0;
      const updated = await transaction.query(
        `UPDATE event_guests
         SET rsvp_status = $1, attending_party_size = $2, responded_at = NOW(), updated_at = NOW()
         WHERE id = $3
         RETURNING rsvp_status, attending_party_size`,
        [parsed.data.status, attendingPartySize, guest.id],
      );
      const history = await transaction.query(
        `INSERT INTO event_guest_rsvp_history
           (event_guest_id, previous_status, new_status, attending_party_size, ip_address, request_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [guest.id, guest.rsvp_status, parsed.data.status, attendingPartySize, req.ip || null, req.requestId || null],
      );
      const notification = await transaction.query(
        `INSERT INTO notifications
           (user_id, title, message, notification_type, related_entity_type, related_entity_id,
            idempotency_key, delivery_channel, delivery_status)
         VALUES ($1, $2, $3, 'event_guest_rsvp', 'event', $4, $5, 'in_app', 'delivered')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          guest.organizer_id,
          `RSVP update: ${guest.event_title}`,
          `${guest.full_name} ${parsed.data.status === 'attending' ? `accepted (${attendingPartySize} attending)` : 'declined'} the invitation.`,
          String(guest.event_id),
          `event-guest-rsvp:${guest.id}:${history.rows[0]?.id}`,
        ],
      );
      if (notification.rows[0]) {
        await transaction.query(
          `INSERT INTO notification_history (notification_id, actor_id, action, details)
           VALUES ($1, NULL, 'created', $2::jsonb)`,
          [notification.rows[0].id, JSON.stringify({ source: 'event_guest_rsvp', channel: 'in_app' })],
        );
      }
      return { data: updated.rows[0] };
    });
    if (!response) return res.status(404).json({ error: 'Invitation not found, expired, or no longer accepts responses.' });
    if (response.invalidPartySize) {
      return res.status(400).json({ error: 'Attendance cannot exceed the invited party size.' });
    }
    return res.json({ data: {
      status: response.data.rsvp_status,
      attendingPartySize: Number(response.data.attending_party_size),
    } });
  }));

  return router;
}
