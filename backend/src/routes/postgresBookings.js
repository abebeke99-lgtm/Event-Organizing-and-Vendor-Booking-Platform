import express from 'express';
import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { notifyAdminEvent } from '../lib/adminNotificationService.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';
import { requirePlatformRole, requirePlatformUser } from '../middleware/requirePlatformUser.js';
import { loadSystemSettings } from '../lib/systemSettings.js';
import { mapBookingRecord } from '../lib/marketplace.js';
import { mapDatabaseEvent } from '../lib/eventCatalog.js';
import { createBookingSnapshot } from '../lib/bookingRules.js';
import {
  checkBookingDateAvailability,
  lockBookingVendor,
  releaseBookingDate,
  reserveBookingDate,
} from '../lib/bookingAvailability.js';
import {
  createEventSchema,
  dateTimeSchema,
  partialEventSchema,
  toMysqlDateTime,
} from '../lib/eventInput.js';
import {
  createPostgresRefundRequest,
  isSafePostgresFinancialNote,
} from '../lib/postgresPaymentManagement.js';
import {
  complaintAttachmentParser,
  sanitizeComplaintAttachmentName,
  validateComplaintAttachment,
} from '../lib/complaintAttachments.js';
import { createR2ObjectKey, sha256Hex } from '../lib/r2Storage.js';
import { MAX_PROFILE_PHOTO_BYTES, validateProfilePhoto } from '../lib/profilePhoto.js';
import { createPostgresDashboardTasksRouter } from './postgresDashboardTasks.js';

const activeBookingStatuses = ['requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress'];
const reservedBookingStatuses = ['accepted', 'confirmed', 'in_progress'];

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function rowsOf(result) {
  return result.rows;
}

function canManageOwnEvent(user) {
  return user.role === 'customer'
    || (user.role === 'provider' && Boolean(user.is_organizer));
}

async function notify(database, { userId, title, message, type, relatedType, relatedId, actorId, idempotencyKey }) {
  if (!userId || Number(userId) === Number(actorId)) return;
  const result = await database.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, title, message, type, relatedType, String(relatedId), idempotencyKey],
  );
  if (result.rows[0]) {
    await database.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [result.rows[0].id, actorId, JSON.stringify({ source: type, channel: 'in_app' })],
    );
  }
}

async function audit(database, req, { actorId, action, entityType, entityId, details }) {
  await database.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [actorId, action, entityType, String(entityId), JSON.stringify(details || {}), req.ip || null,
      req.requestId || null],
  );
}

function futureDate(value) {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date > new Date();
}

function validDateOnly(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function vendorStatusLabel(status) {
  return ({
    requested: 'Pending',
    under_review: 'Under Review',
    quoted: 'Quoted',
    accepted: 'Accepted',
    confirmed: 'Confirmed',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    completed: 'Completed',
    draft: 'Draft',
  })[status] || status;
}

function mapQuote(row) {
  return {
    id: Number(row.id),
    vendorId: Number(row.vendor_id),
    vendorName: row.vendor_name || null,
    eventId: row.event_id === null ? null : Number(row.event_id),
    serviceId: row.service_id === null ? null : Number(row.service_id),
    event: row.requested_event_name || row.event_title || null,
    eventTitle: row.requested_event_name || row.event_title || null,
    eventDate: row.requested_date || null,
    eventLocation: row.requested_location || null,
    guestCount: row.guest_count === null ? null : Number(row.guest_count),
    budget: row.budget === null ? null : Number(row.budget),
    eventType: row.requested_event_type || null,
    contactPhone: row.requested_phone || null,
    requiredServices: row.required_services || '',
    additionalRequirements: row.additional_requirements || '',
    requestMessage: row.request_message || '',
    service: row.service_description,
    status: row.status,
    amount: Number(row.amount || 0),
    currency: String(row.currency || 'ETB').trim(),
    validUntil: row.valid_until || null,
    notes: row.notes || '',
    createdAt: row.created_at || null,
  };
}

const eventImageUpload = express.raw({
  type: ['image/jpeg', 'image/png', 'image/webp'],
  limit: MAX_PROFILE_PHOTO_BYTES,
});

function createPostgresPlatformRouter({ database, storage = null }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  router.use('/dashboard-tasks', requirePlatformRole('provider'), createPostgresDashboardTasksRouter({
    database: normalizedDatabase,
    resolveOwnerId: (req) => req.platformUser.id,
  }));

  router.post('/events/:id/media', requirePlatformUser, eventImageUpload, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Event organizer access is required.' });
    }
    if (!storage) return res.status(503).json({ error: 'Event image storage is unavailable.' });
    const eventId = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!eventId.success) return res.status(400).json({ error: 'Event ID is invalid.' });
    const contentType = req.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    const validation = validateProfilePhoto(contentType, req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });

    const event = rowsOf(await database.query(
      'SELECT id, status FROM events WHERE id = $1 AND organizer_id = $2',
      [eventId.data, req.platformUser.id],
    ))[0];
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    if (['completed', 'cancelled'].includes(event.status)) {
      return res.status(409).json({ error: 'Completed or cancelled events cannot receive images.' });
    }

    const objectKey = createR2ObjectKey('event-media', eventId.data, contentType);
    await storage.putObject({ key: objectKey, body: req.body, contentType });
    let mediaId;
    try {
      mediaId = await database.inTransaction(async (tx) => {
        const inserted = await tx.query(
          `INSERT INTO event_media
             (event_id, uploaded_by, original_name, content_type, file_size, object_key, sha256)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            eventId.data,
            req.platformUser.id,
            `event-image.${contentType === 'image/jpeg' ? 'jpg' : contentType.slice(6)}`,
            contentType,
            req.body.length,
            objectKey,
            sha256Hex(req.body),
          ],
        );
        mediaId = Number(inserted.rows[0].id);
        await audit(tx, req, {
          actorId: req.platformUser.id,
          action: 'event.media_uploaded',
          entityType: 'event',
          entityId: eventId.data,
          details: { mediaId, contentType, fileSize: req.body.length, storage: 'r2' },
        });
        return mediaId;
      });
    } catch (error) {
      try {
        await storage.deleteObject({ key: objectKey });
      } catch {
        console.error('Failed to remove an R2 event image after its database transaction failed.');
      }
      throw error;
    }
    return res.status(201).json({
      success: true,
      data: { id: mediaId, url: `/api/platform/events/${eventId.data}/media/${mediaId}` },
    });
  }));

  router.get('/events/:eventId/media/:mediaId', asyncHandler(async (req, res) => {
    if (!storage) return res.status(503).json({ error: 'Event image storage is unavailable.' });
    const eventId = z.coerce.number().int().positive().safeParse(req.params.eventId);
    const mediaId = z.coerce.number().int().positive().safeParse(req.params.mediaId);
    if (!eventId.success || !mediaId.success) return res.status(400).json({ error: 'Image ID is invalid.' });
    const result = await database.query(
      `SELECT em.object_key, e.status, e.published_at
       FROM event_media em JOIN events e ON e.id = em.event_id
       WHERE em.id = $1 AND em.event_id = $2`,
      [mediaId.data, eventId.data],
    );
    const media = result.rows[0];
    const publiclyVisible = media && (
      ['active', 'published', 'upcoming', 'open', 'booked', 'in_progress'].includes(media.status)
      || (media.status === 'completed' && media.published_at)
    );
    if (!publiclyVisible) return res.status(404).json({ error: 'Event image not found.' });
    const url = await storage.getReadUrl({
      key: media.object_key,
      expiresIn: 300,
      contentDisposition: 'inline',
    });
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.redirect(302, url);
  }));

  router.get('/bookings', requirePlatformUser, asyncHandler(async (req, res) => {
    let rows;
    if (req.platformUser.role === 'provider') {
      rows = rowsOf(await database.query(
        `SELECT b.id, b.event_id, b.vendor_id, b.service_description, b.quoted_amount, b.currency,
                b.status, b.moderation_reason, b.created_at, e.title AS event_title,
                TO_CHAR(e.start_date, 'YYYY-MM-DD') AS event_start_date,
                u.full_name AS customer_name, vp.business_name AS vendor_name
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN users u ON u.id = e.organizer_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE e.organizer_id = $1 OR vp.user_id = $1
         ORDER BY b.created_at DESC`,
        [req.platformUser.id],
      ));
    } else {
      rows = rowsOf(await database.query(
        `SELECT b.id, b.event_id, b.vendor_id, b.service_description, b.quoted_amount, b.currency,
                b.status, b.moderation_reason, b.created_at, e.title AS event_title,
                TO_CHAR(e.start_date, 'YYYY-MM-DD') AS event_start_date,
                u.full_name AS customer_name, vp.business_name AS vendor_name
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN users u ON u.id = e.organizer_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE e.organizer_id = $1 ORDER BY b.created_at DESC`,
        [req.platformUser.id],
      ));
    }
    return res.json({ data: rows.map(mapBookingRecord) });
  }));

  router.get('/events/mine', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role === 'provider' && !req.platformUser.is_organizer) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const result = await database.query(
      `SELECT id, title, event_type, description, city, venue, cover_image_url,
              gallery_images, start_date, end_date, budget, guest_count, capacity,
              notes, status, published_at, created_at
       FROM events
       WHERE organizer_id = $1 AND archived_at IS NULL
       ORDER BY start_date DESC, id DESC`,
      [req.platformUser.id],
    );
    return res.json({
      data: rowsOf(result).map((row) => ({
        ...mapDatabaseEvent(row),
        notes: row.notes || '',
        guestCount: row.guest_count === null ? null : Number(row.guest_count),
      })),
    });
  }));

  router.post('/events', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const parsed = createEventSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid event details.' });
    }

    const event = parsed.data;
    const created = await database.inTransaction(async (tx) => {
      const inserted = await tx.query(
        `INSERT INTO events (
           organizer_id, title, event_type, description, city, venue, cover_image_url,
           gallery_images, start_date, end_date, budget, guest_count, capacity, notes, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, 'draft')
         RETURNING id, title, event_type, description, city, venue, cover_image_url,
                   gallery_images, start_date, end_date, budget, guest_count, capacity,
                   notes, status, published_at, created_at`,
        [
          req.platformUser.id,
          event.title,
          event.type,
          event.description || null,
          event.city || null,
          event.venue || null,
          event.coverImageUrl || null,
          JSON.stringify(event.galleryImages || []),
          toMysqlDateTime(event.startDate),
          toMysqlDateTime(event.endDate),
          event.budget,
          event.guestCount,
          event.capacity,
          event.notes || null,
        ],
      );
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.created',
        entityType: 'event',
        entityId: inserted.rows[0].id,
        details: { title: event.title, status: 'draft' },
      });
      return inserted.rows[0];
    });

    return res.status(201).json({
      success: true,
      data: {
        ...mapDatabaseEvent(created),
        notes: created.notes || '',
        guestCount: created.guest_count === null ? null : Number(created.guest_count),
      },
    });
  }));

  router.patch('/events/:id', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = partialEventSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success || Object.keys(parsed.data || {}).length === 0) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Provide valid event changes.' });
    }

    const value = parsed.data;
    const fields = [
      ['title', 'title', value.title],
      ['event_type', 'type', value.type],
      ['description', 'description', value.description],
      ['city', 'city', value.city],
      ['venue', 'venue', value.venue],
      ['cover_image_url', 'coverImageUrl', value.coverImageUrl],
      ['gallery_images', 'galleryImages', value.galleryImages === undefined ? undefined : JSON.stringify(value.galleryImages)],
      ['start_date', 'startDate', value.startDate === undefined ? undefined : toMysqlDateTime(value.startDate)],
      ['end_date', 'endDate', value.endDate === undefined ? undefined : toMysqlDateTime(value.endDate)],
      ['budget', 'budget', value.budget],
      ['guest_count', 'guestCount', value.guestCount],
      ['capacity', 'capacity', value.capacity],
      ['notes', 'notes', value.notes],
    ].filter(([, , fieldValue]) => fieldValue !== undefined);

    const result = await database.inTransaction(async (tx) => {
      const current = rowsOf(await tx.query(
        `SELECT id, organizer_id, title, event_type, description, city, venue, cover_image_url,
                gallery_images, start_date, end_date, budget, guest_count, capacity, notes, status
         FROM events WHERE id = $1 FOR UPDATE`,
        [id.data],
      ))[0];
      if (!current || Number(current.organizer_id) !== Number(req.platformUser.id)) {
        return { status: 404, error: 'Event not found.' };
      }
      if (['completed', 'cancelled'].includes(current.status)) {
        return { status: 409, error: 'Completed or cancelled events cannot be edited.' };
      }

      const nextStartDate = value.startDate === undefined ? current.start_date : value.startDate;
      const nextEndDate = value.endDate === undefined ? current.end_date : value.endDate;
      if (nextEndDate && new Date(nextEndDate).getTime() <= new Date(nextStartDate).getTime()) {
        return { status: 400, error: 'Event end date must be after its start date.' };
      }
      if (value.capacity !== undefined && value.capacity !== null) {
        const inventory = rowsOf(await tx.query(
          `SELECT COALESCE(SUM(tt.sold_quantity), 0)::int AS sold,
                  COALESCE((
                    SELECT SUM(tb.quantity) FROM event_ticket_bookings tb
                    WHERE tb.event_id = $1
                      AND tb.booking_status = 'pending_payment'
                      AND tb.created_at >= NOW() - INTERVAL '15 minutes'
                  ), 0)::int AS reserved
           FROM event_ticket_types tt
           WHERE tt.event_id = $1 AND tt.status = 'active'`,
          [id.data],
        ))[0];
        if (Number(inventory.sold) + Number(inventory.reserved) > value.capacity) {
          return { status: 409, error: 'Event capacity cannot be lower than tickets sold or reserved.' };
        }
      }

      const assignments = fields.map(([column], index) => (
        `${column} = $${index + 1}${column === 'gallery_images' ? '::jsonb' : ''}`
      ));
      await tx.query(
        `UPDATE events SET ${assignments.join(', ')} WHERE id = $${fields.length + 1}`,
        [...fields.map(([, , fieldValue]) => fieldValue), id.data],
      );
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.updated',
        entityType: 'event',
        entityId: id.data,
        details: { fields: fields.map(([, field]) => field) },
      });
      return { status: 200, event: { id: id.data, ...value, status: current.status } };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, data: result.event });
  }));

  router.patch('/events/:id/publish', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID is invalid.' });
    const result = await database.inTransaction(async (tx) => {
      const event = rowsOf(await tx.query(
        'SELECT id, organizer_id, status FROM events WHERE id = $1 FOR UPDATE',
        [id.data],
      ))[0];
      if (!event || Number(event.organizer_id) !== Number(req.platformUser.id)) {
        return { status: 404, error: 'Event not found.' };
      }
      if (['cancelled', 'completed'].includes(event.status)) {
        return { status: 409, error: 'This event cannot be published.' };
      }
      await tx.query(
        `UPDATE events SET status = 'active', published_at = COALESCE(published_at, NOW())
         WHERE id = $1`,
        [id.data],
      );
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.published',
        entityType: 'event',
        entityId: id.data,
        details: { previousStatus: event.status },
      });
      return { status: 200 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, data: { id: id.data, status: 'active' } });
  }));

  router.patch('/events/:id/cancel', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID is invalid.' });
    const result = await database.inTransaction(async (tx) => {
      const event = rowsOf(await tx.query(
        'SELECT id, organizer_id, status FROM events WHERE id = $1 FOR UPDATE',
        [id.data],
      ))[0];
      if (!event || Number(event.organizer_id) !== Number(req.platformUser.id)) {
        return { status: 404, error: 'Event not found.' };
      }
      if (event.status === 'completed') {
        return { status: 409, error: 'Completed events cannot be cancelled.' };
      }
      const activeBookings = rowsOf(await tx.query(
        `SELECT COUNT(*)::int AS total FROM bookings
         WHERE event_id = $1 AND status IN
           ('requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress')`,
        [id.data],
      ))[0];
      if (Number(activeBookings.total)) {
        return { status: 409, error: 'Cancel or resolve active bookings before cancelling this event.' };
      }
      await tx.query("UPDATE events SET status = 'cancelled' WHERE id = $1", [id.data]);
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.cancelled',
        entityType: 'event',
        entityId: id.data,
        details: { previousStatus: event.status },
      });
      return { status: 200 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json({ success: true, data: { id: id.data, status: 'cancelled' } });
  }));

  router.delete('/events/:id', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Provider event access is required.' });
    }
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Event ID is invalid.' });
    const result = await database.inTransaction(async (tx) => {
      const event = rowsOf(await tx.query(
        'SELECT id, organizer_id, status FROM events WHERE id = $1 FOR UPDATE',
        [id.data],
      ))[0];
      if (!event || Number(event.organizer_id) !== Number(req.platformUser.id)) {
        return { status: 404, error: 'Event not found.' };
      }
      if (event.status !== 'draft') {
        return { status: 409, error: 'Only draft events can be deleted.' };
      }
      for (const [table, message] of [
        ['bookings', 'Events with bookings cannot be deleted.'],
        ['event_history', 'Events with planning history cannot be deleted.'],
        ['event_budget_categories', 'Events with budget records cannot be deleted.'],
        ['event_expenses', 'Events with expenses cannot be deleted.'],
        ['event_vendor_tasks', 'Events with vendor tasks cannot be deleted.'],
        ['event_ticket_bookings', 'Events with ticket bookings cannot be deleted.'],
      ]) {
        const references = rowsOf(await tx.query(
          `SELECT COUNT(*)::int AS total FROM ${table} WHERE event_id = $1`,
          [id.data],
        ))[0];
        if (Number(references.total)) return { status: 409, error: message };
      }
      await tx.query(
        `DELETE FROM events WHERE id = $1 AND organizer_id = $2 AND status = 'draft'`,
        [id.data, req.platformUser.id],
      );
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.deleted',
        entityType: 'event',
        entityId: id.data,
        details: { previousStatus: event.status },
      });
      return { status: 204 };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(204).end();
  }));

  router.post('/bookings', requirePlatformUser, asyncHandler(async (req, res) => {
    if (!canManageOwnEvent(req.platformUser)) {
      return res.status(403).json({ error: 'Only customers and providers with event access can create bookings.' });
    }
    const parsed = z.object({
      eventId: z.coerce.number().int().positive(),
      serviceId: z.coerce.number().int().positive(),
      notes: z.string().trim().max(500).optional().default(''),
    }).safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid booking request.' });

    const result = await database.inTransaction(async (tx) => {
      const event = rowsOf(await tx.query(
        'SELECT id, organizer_id, status, start_date, title FROM events WHERE id = $1 FOR UPDATE',
        [parsed.data.eventId],
      ))[0];
      if (!event || Number(event.organizer_id) !== Number(req.platformUser.id)) {
        throw httpError('Event not found.', 404);
      }
      if (!['active', 'published', 'upcoming', 'open'].includes(event.status)) {
        throw httpError('This event is not accepting bookings.', 409);
      }
      const service = rowsOf(await tx.query(
        `SELECT s.id, s.vendor_id, s.title, s.price, s.currency, vp.user_id AS vendor_user_id,
                vp.business_name AS vendor_name
         FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
         JOIN users vu ON vu.id = vp.user_id AND vu.status = 'active'
         WHERE s.id = $1 AND s.status = 'active' AND vp.verification_status = 'verified'
         FOR UPDATE OF s`,
        [parsed.data.serviceId],
      ))[0];
      if (!service) throw httpError('Service not found.', 404);
      if (Number(service.price) <= 0) throw httpError('This service requires a custom quote.', 409);
      await lockBookingVendor(tx, service.vendor_id);
      if (!futureDate(event.start_date)) throw httpError('The event must have a future scheduled date.', 409);
      const scheduledDate = event.start_date;
      await checkBookingDateAvailability(tx, { vendorId: service.vendor_id, bookingId: 0, scheduledDate });
      const duplicate = rowsOf(await tx.query(
        `SELECT id FROM bookings
         WHERE event_id = $1 AND service_id = $2 AND status = ANY($3::varchar[])
         LIMIT 1 FOR UPDATE`,
        [event.id, service.id, activeBookingStatuses],
      ))[0];
      if (duplicate) throw httpError('A booking request for this service already exists for the event.', 409);

      const booking = rowsOf(await tx.query(
        `INSERT INTO bookings
           (event_id, vendor_id, service_id, scheduled_date, service_description, quoted_amount, currency, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'requested') RETURNING id`,
        [event.id, service.vendor_id, service.id, scheduledDate,
          (parsed.data.notes ? `${service.title} - ${parsed.data.notes}` : service.title).slice(0, 255),
          service.price, service.currency || 'ETB'],
      ))[0];
      await tx.query(
        `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'created', NULL, 'requested', $3::jsonb)`,
        [booking.id, req.platformUser.id, JSON.stringify({ eventId: Number(event.id), serviceId: Number(service.id) })],
      );
      await notify(tx, {
        userId: service.vendor_user_id,
        title: 'Booking requested',
        message: `A new booking request was submitted for ${event.title}.`,
        type: 'booking', relatedType: 'booking', relatedId: booking.id, actorId: req.platformUser.id,
        idempotencyKey: `booking:${booking.id}:requested:${service.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id, action: 'booking.requested', entityType: 'booking',
        entityId: booking.id, details: { eventId: Number(event.id), serviceId: Number(service.id), vendorId: Number(service.vendor_id) },
      });
      return { id: Number(booking.id), event, service };
    });
    return res.status(201).json({
      data: {
        ...createBookingSnapshot({
          id: result.id, status: 'requested', quotedAmount: result.service.price,
          currency: result.service.currency, serviceTitle: result.service.title,
        }),
        reference: `BK-${String(result.id).padStart(6, '0')}`,
        eventId: Number(result.event.id),
        vendorId: Number(result.service.vendor_id),
      },
    });
  }));

  router.patch('/bookings/:id/status', requirePlatformUser, asyncHandler(async (req, res) => {
    const parsed = z.object({
      status: z.enum(['under_review', 'quoted', 'accepted', 'rejected', 'cancelled', 'completed']),
      reason: z.string().trim().max(500).optional().default(''),
    }).safeParse(req.body || {});
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid booking status.' });
    if (!id.success) return res.status(400).json({ error: 'Booking ID is invalid.' });
    if (req.platformUser.role === 'provider' && parsed.data.status === 'rejected' && parsed.data.reason.length < 5) {
      return res.status(400).json({ error: 'Provide a rejection reason of at least five characters.' });
    }

    await database.inTransaction(async (tx) => {
      const settings = await loadSystemSettings(tx, [
        'booking_confirmation_workflow', 'booking_cancellation_cutoff_hours',
      ]);
      const booking = rowsOf(await tx.query(
        `SELECT b.id, b.status, b.vendor_id, b.scheduled_date, e.start_date, e.title AS event_title,
                e.organizer_id, vp.user_id AS vendor_user_id, vp.business_name AS vendor_name,
                vp.verification_status AS vendor_verification_status
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE b.id = $1 FOR UPDATE OF b`,
        [id.data],
      ))[0];
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      const isVendor = Number(booking.vendor_user_id) === Number(req.platformUser.id);
      const isOrganizer = Number(booking.organizer_id) === Number(req.platformUser.id);
      if (!isVendor && !isOrganizer) throw httpError('Access denied.', 403);
      if (isVendor && booking.vendor_verification_status !== 'verified') {
        throw httpError('Vendor verification is required to respond to bookings.', 403);
      }
      const vendorTransitions = {
        requested: ['under_review', 'accepted', 'rejected'],
        under_review: ['quoted', 'accepted', 'rejected'],
        quoted: ['accepted', 'rejected'],
        confirmed: ['completed'],
      };
      const customerTransitions = {
        requested: ['cancelled'], under_review: ['cancelled'], quoted: ['cancelled'], accepted: ['cancelled'],
      };
      const nextStatus = parsed.data.status;
      const allowed = (isVendor ? vendorTransitions[booking.status] : customerTransitions[booking.status]) || [];
      if (!allowed.includes(nextStatus)) {
        throw httpError(`Cannot change booking from ${booking.status} to ${nextStatus}.`, 409);
      }
      if (isVendor && nextStatus === 'accepted' && settings.booking_confirmation_workflow === 'administrator_approval') {
        throw httpError('Bookings require administrator approval before confirmation.', 409);
      }
      const scheduledDate = booking.scheduled_date || booking.start_date;
      if (isOrganizer && nextStatus === 'cancelled') {
        const cutoffHours = Number(settings.booking_cancellation_cutoff_hours ?? 24);
        if (new Date(scheduledDate).getTime() - Date.now() <= cutoffHours * 3600000) {
          throw httpError('This booking is inside the configured cancellation cutoff.', 409);
        }
      }
      if (nextStatus === 'accepted') {
        if (!futureDate(scheduledDate)) throw httpError('A booking cannot be confirmed after its scheduled date.', 409);
        const availability = await checkBookingDateAvailability(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate });
        await reserveBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate, availability });
      }
      if (nextStatus === 'completed' && futureDate(scheduledDate)) {
        throw httpError('A booking cannot be marked completed before its scheduled date.', 409);
      }
      if (nextStatus === 'completed' && (!scheduledDate || Number.isNaN(new Date(scheduledDate).getTime()))) {
        throw httpError('A booking cannot be marked completed before its scheduled date.', 409);
      }
      await tx.query(
        `UPDATE bookings SET status = $1, scheduled_date = COALESCE(scheduled_date, $2),
           moderation_reason = $3 WHERE id = $4`,
        [nextStatus, scheduledDate, parsed.data.reason || null, booking.id],
      );
      if (nextStatus === 'cancelled') {
        await releaseBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate });
      }
      await tx.query(
        `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, reason)
         VALUES ($1, $2, 'status_changed', $3, $4, $5)`,
        [booking.id, req.platformUser.id, booking.status, nextStatus, parsed.data.reason || null],
      );
      const targetIds = new Set([Number(booking.organizer_id), Number(booking.vendor_user_id)]);
      for (const userId of targetIds) {
        await notify(tx, {
          userId, title: `Booking ${nextStatus.replaceAll('_', ' ')}`,
          message: `Booking ${booking.id} for ${booking.event_title} is now ${nextStatus.replaceAll('_', ' ')}.${parsed.data.reason ? ` Reason: ${parsed.data.reason}` : ''}`,
          type: 'booking', relatedType: 'booking', relatedId: booking.id, actorId: req.platformUser.id,
          idempotencyKey: `booking:${booking.id}:${nextStatus}:${userId}`,
        });
      }
      await audit(tx, req, {
        actorId: req.platformUser.id, action: `booking.${nextStatus}`, entityType: 'booking',
        entityId: booking.id, details: { previousStatus: booking.status, reason: parsed.data.reason || null },
      });
    });
    return res.json({ data: { id: id.data, status: parsed.data.status } });
  }));

  router.post(['/quotes', '/service-quote-requests'], requirePlatformUser, asyncHandler(async (req, res) => {
    if (!['customer', 'provider'].includes(req.platformUser.role)) {
      return res.status(403).json({ error: 'Customer or organizer access is required.' });
    }
    const parsed = z.object({
      vendorId: z.coerce.number().int().positive().optional(),
      serviceId: z.coerce.number().int().positive(),
      eventId: z.coerce.number().int().positive().optional(),
      requestKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i).optional(),
      eventName: z.string().trim().min(2).max(180).optional(),
      eventDate: dateTimeSchema.refine(
        (value) => new Date(value).getTime() > Date.now(),
        'Event date must be in the future.',
      ),
      eventLocation: z.string().trim().min(1).max(120),
      eventType: z.string().trim().min(2).max(80),
      contactPhone: z.string().trim().min(7).max(30).regex(/^\+?[0-9][0-9 ()-]{5,28}$/),
      guestCount: z.coerce.number().int().positive().max(100000).optional(),
      budget: z.coerce.number().nonnegative().max(100000000).optional(),
      requiredServices: z.string().trim().max(1000).optional().default(''),
      additionalRequirements: z.string().trim().max(2000).optional().default(''),
      message: z.string().trim().max(2000).optional().default(''),
      notes: z.string().trim().max(2000).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid quote request.' });

    const result = await database.inTransaction(async (tx) => {
      const service = rowsOf(await tx.query(
        `SELECT s.id, s.title, s.price, s.currency, s.vendor_id, vp.user_id AS vendor_user_id
         FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
         JOIN users vu ON vu.id = vp.user_id AND vu.status = 'active'
         WHERE s.id = $1 AND s.status = 'active' AND vp.verification_status = 'verified'`,
        [parsed.data.serviceId],
      ))[0];
      if (!service) throw httpError('Service not found.', 404);
      if (parsed.data.vendorId && Number(service.vendor_id) !== parsed.data.vendorId) {
        throw httpError('The selected service does not belong to this vendor.', 400);
      }
      if (parsed.data.requestKey) {
        const existing = rowsOf(await tx.query(
          'SELECT id, service_id, status, customer_id FROM quotations WHERE request_key = $1',
          [parsed.data.requestKey],
        ))[0];
        if (existing) {
          if (Number(existing.customer_id) !== Number(req.platformUser.id)
            || Number(existing.service_id) !== Number(service.id)) {
            throw httpError('This request key has already been used.', 409);
          }
          return { duplicate: true, data: { id: Number(existing.id), status: existing.status, serviceId: Number(service.id), serviceTitle: service.title } };
        }
      }
      if (parsed.data.eventId) {
        const event = rowsOf(await tx.query(
          'SELECT id FROM events WHERE id = $1 AND organizer_id = $2',
          [parsed.data.eventId, req.platformUser.id],
        ))[0];
        if (!event) throw httpError('Event not found.', 404);
      }
      const quote = rowsOf(await tx.query(
        `INSERT INTO quotations
           (vendor_id, customer_id, event_id, service_id, request_key, requested_event_name,
            requested_date, requested_location, guest_count, budget, requested_event_type,
            requested_phone, required_services, additional_requirements, request_message,
            service_description, amount, currency, status, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 0, $17, 'draft', $18)
         RETURNING id`,
        [service.vendor_id, req.platformUser.id, parsed.data.eventId || null, service.id,
          parsed.data.requestKey || null, parsed.data.eventName || null, toMysqlDateTime(parsed.data.eventDate),
          parsed.data.eventLocation, parsed.data.guestCount ?? null, parsed.data.budget ?? null,
          parsed.data.eventType, parsed.data.contactPhone || req.platformUser.phone || null,
          parsed.data.requiredServices || null, parsed.data.additionalRequirements || null,
          parsed.data.message || null, service.title, service.currency || 'ETB', parsed.data.notes || null],
      ))[0];
      await notify(tx, {
        userId: service.vendor_user_id, title: 'New service request',
        message: `${req.platformUser.full_name || 'A customer'} requested ${service.title}${parsed.data.eventName ? ` for ${parsed.data.eventName}` : ''}.`,
        type: 'quotation', relatedType: 'quotation', relatedId: quote.id, actorId: req.platformUser.id,
        idempotencyKey: `quotation-request:${quote.id}:${service.vendor_user_id}`,
      });
      return { duplicate: false, data: { id: Number(quote.id), status: 'draft', serviceId: Number(service.id), serviceTitle: service.title } };
    });
    return res.status(result.duplicate ? 200 : 201).json({ data: result.data });
  }));

  router.post('/events/:eventId/bulk-rfq', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_organizer) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const eventId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).safeParse(req.params.eventId);
    const parsed = z.object({
      serviceIds: z.array(z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(20),
      requestKey: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
      message: z.string().trim().max(2000).optional().default(''),
    }).strict().superRefine((value, context) => {
      if (new Set(value.serviceIds).size !== value.serviceIds.length) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ['serviceIds'], message: 'Select each service only once.' });
      }
    }).safeParse(req.body || {});
    if (!eventId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Invalid bulk quotation request.' });
    }

    const result = await database.inTransaction(async (tx) => {
      const event = rowsOf(await tx.query(
        `SELECT id, organizer_id, title, event_type, city, venue, start_date, guest_count, budget, status
         FROM events WHERE id = $1 FOR UPDATE`,
        [eventId.data],
      ))[0];
      if (!event || Number(event.organizer_id) !== Number(req.platformUser.id)) {
        throw httpError('Event not found.', 404);
      }
      if (['cancelled', 'completed'].includes(event.status)) {
        throw httpError('This event is no longer accepting quotation requests.', 409);
      }
      if (!futureDate(event.start_date)) {
        throw httpError('The event must have a future scheduled date.', 409);
      }
      const eventLocation = String(event.venue || event.city || '').trim();
      if (!eventLocation) {
        throw httpError('Add an event venue or city before requesting vendor quotations.', 409);
      }
      if (eventLocation.length > 120) {
        throw httpError('Shorten the event venue to 120 characters or fewer before requesting quotations.', 409);
      }

      await tx.query(
        'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
        [`eventhub-bulk-rfq:${req.platformUser.id}:${parsed.data.requestKey}`],
      );
      const requestKeys = parsed.data.serviceIds.map((serviceId) => `${parsed.data.requestKey}:${serviceId}`);
      const existing = rowsOf(await tx.query(
        `SELECT id, request_key, customer_id, event_id, service_id, vendor_id, status
         FROM quotations WHERE request_key LIKE $1`,
        [`${parsed.data.requestKey}:%`],
      ));
      if (existing.length) {
        const existingByKey = new Map(existing.map((quote) => [quote.request_key, quote]));
        const isSameRequest = existing.length === requestKeys.length && requestKeys.every((key, index) => {
          const quote = existingByKey.get(key);
          return quote
            && Number(quote.customer_id) === Number(req.platformUser.id)
            && Number(quote.event_id) === Number(event.id)
            && Number(quote.service_id) === parsed.data.serviceIds[index];
        });
        if (!isSameRequest) throw httpError('This request key has already been used.', 409);
        return {
          duplicate: true,
          eventId: Number(event.id),
          quotations: existing.map((quote) => ({
            id: Number(quote.id),
            serviceId: Number(quote.service_id),
            vendorId: Number(quote.vendor_id),
            status: quote.status,
          })),
        };
      }

      const serviceRows = rowsOf(await tx.query(
        `SELECT s.id, s.title, s.currency, s.vendor_id, vp.user_id AS vendor_user_id
         FROM services s
         JOIN vendor_profiles vp ON vp.id = s.vendor_id
         JOIN users vu ON vu.id = vp.user_id AND vu.status = 'active'
         WHERE s.id = ANY($1::bigint[]) AND s.status = 'active'
           AND vp.verification_status = 'verified'
         ORDER BY s.id`,
        [parsed.data.serviceIds],
      ));
      const servicesById = new Map(serviceRows.map((service) => [Number(service.id), service]));
      if (servicesById.size !== parsed.data.serviceIds.length) {
        throw httpError('One or more selected services are unavailable.', 404);
      }

      const quotations = [];
      for (const serviceId of parsed.data.serviceIds) {
        const service = servicesById.get(serviceId);
        const key = `${parsed.data.requestKey}:${serviceId}`;
        const quote = rowsOf(await tx.query(
          `INSERT INTO quotations
             (vendor_id, customer_id, event_id, service_id, request_key, requested_event_name,
              requested_date, requested_location, guest_count, budget, requested_event_type,
              requested_phone, request_message, service_description, amount, currency, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 0, $15, 'draft')
           RETURNING id`,
          [
            service.vendor_id,
            req.platformUser.id,
            event.id,
            service.id,
            key,
            event.title,
            event.start_date,
            eventLocation,
            event.guest_count ?? null,
            event.budget ?? null,
            event.event_type,
            req.platformUser.phone || null,
            parsed.data.message || null,
            service.title,
            service.currency || 'ETB',
          ],
        ))[0];
        quotations.push({
          id: Number(quote.id),
          serviceId: Number(service.id),
          vendorId: Number(service.vendor_id),
          status: 'draft',
        });
        await notify(tx, {
          userId: service.vendor_user_id,
          title: 'New service request',
          message: `${req.platformUser.full_name || 'An organizer'} requested ${service.title} for ${event.title}.`,
          type: 'quotation',
          relatedType: 'quotation',
          relatedId: quote.id,
          actorId: req.platformUser.id,
          idempotencyKey: `quotation-request:${quote.id}:${service.vendor_user_id}`,
        });
      }
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'event.bulk_rfq_created',
        entityType: 'event',
        entityId: event.id,
        details: { serviceIds: parsed.data.serviceIds, quotationIds: quotations.map(({ id }) => id) },
      });
      return { duplicate: false, eventId: Number(event.id), quotations };
    });
    return res.status(result.duplicate ? 200 : 201).json({ data: result });
  }));

  router.patch('/quotations/:id/respond', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(['sent', 'declined']),
      amount: z.coerce.number().finite().nonnegative().max(100000000).optional(),
      notes: z.string().trim().max(2000).optional().default(''),
      validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: 'A valid quote response is required.' });
    if (parsed.data.status === 'sent' && parsed.data.amount === undefined) {
      return res.status(400).json({ error: 'Enter the quote amount before sending a response.' });
    }
    const result = await database.inTransaction(async (tx) => {
      const quote = rowsOf(await tx.query(
        `SELECT q.id, q.customer_id, q.status, vp.id AS vendor_id
         FROM quotations q JOIN vendor_profiles vp ON vp.id = q.vendor_id
         JOIN users vu ON vu.id = vp.user_id AND vu.status = 'active'
         WHERE q.id = $1 AND vp.user_id = $2 AND vp.verification_status = 'verified'
         FOR UPDATE OF q`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!quote || !['draft', 'revision_requested'].includes(quote.status)) {
        throw httpError('Open quote request not found.', 404);
      }
      await tx.query(
        `UPDATE quotations SET status = $1, amount = COALESCE($2, amount),
           notes = CASE
             WHEN NULLIF(notes, '') IS NULL THEN NULLIF($3, '')
             WHEN NULLIF($3, '') IS NULL THEN notes
             ELSE notes || E'\\n\\n' || $3
           END,
           valid_until = NULLIF($4, '')::date, updated_at = NOW()
         WHERE id = $5 AND vendor_id = $6`,
        [parsed.data.status, parsed.data.amount ?? null,
          parsed.data.notes ? `Vendor response: ${parsed.data.notes}` : '',
          parsed.data.validUntil || '', id.data, quote.vendor_id],
      );
      await notify(tx, {
        userId: quote.customer_id, title: parsed.data.status === 'sent' ? 'Vendor quotation received' : 'Vendor declined request',
        message: parsed.data.status === 'sent'
          ? `A vendor responded to quotation #${id.data}. Review the quotation in your dashboard.`
          : `A vendor declined quotation request #${id.data}.`,
        type: 'quotation', relatedType: 'quotation', relatedId: id.data, actorId: req.platformUser.id,
        idempotencyKey: `quotation-response:${id.data}:${quote.status}:${parsed.data.status}:${quote.customer_id}`,
      });
      return { id: id.data, status: parsed.data.status, amount: parsed.data.amount, validUntil: parsed.data.validUntil || null };
    });
    return res.json({ data: result });
  }));

  router.get('/organizer/quotations', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_organizer) return res.status(403).json({ error: 'Provider organizer access is required.' });
    const rows = rowsOf(await database.query(
      `SELECT q.*, vp.business_name AS vendor_name, e.title AS event_title
       FROM quotations q JOIN vendor_profiles vp ON vp.id = q.vendor_id
       LEFT JOIN events e ON e.id = q.event_id
       WHERE q.customer_id = $1 AND (q.event_id IS NULL OR e.organizer_id = $1)
       ORDER BY q.created_at DESC, q.id DESC`,
      [req.platformUser.id],
    ));
    return res.json({ data: rows.map(mapQuote) });
  }));

  router.patch('/organizer/quotations/:id/decision', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_organizer) return res.status(403).json({ error: 'Provider organizer access is required.' });
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(['accepted', 'declined', 'revision_requested', 'cancelled']),
      reason: z.string().trim().max(500).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'A valid quotation decision is required.' });
    }
    if (parsed.data.status === 'revision_requested' && parsed.data.reason.length < 5) {
      return res.status(400).json({ error: 'Enter at least five characters describing the requested revision.' });
    }
    await database.inTransaction(async (tx) => {
      const quote = rowsOf(await tx.query(
        `SELECT q.id, q.status, q.event_id, q.customer_id, vp.user_id AS vendor_user_id, e.organizer_id
         FROM quotations q JOIN vendor_profiles vp ON vp.id = q.vendor_id
         LEFT JOIN events e ON e.id = q.event_id
         WHERE q.id = $1 AND q.customer_id = $2 FOR UPDATE OF q`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!quote || (quote.event_id && Number(quote.organizer_id) !== Number(req.platformUser.id))) {
        throw httpError('Quotation not found.', 404);
      }
      if (parsed.data.status === 'cancelled'
        ? quote.status !== 'draft'
        : !['sent', 'revision_requested'].includes(quote.status)) {
        throw httpError('This quotation is no longer awaiting a decision.', 409);
      }
      await tx.query(
        `UPDATE quotations SET status = $1, updated_at = NOW(),
           notes = CASE
             WHEN NULLIF(notes, '') IS NULL THEN NULLIF($2, '')
             WHEN NULLIF($2, '') IS NULL THEN notes
             ELSE notes || E'\\n\\n' || $2
           END WHERE id = $3`,
        [parsed.data.status, parsed.data.reason ? `Organizer: ${parsed.data.reason}` : '', id.data],
      );
      await notify(tx, {
        userId: quote.vendor_user_id, title: 'Quotation update',
        message: `The organizer ${parsed.data.status.replaceAll('_', ' ')} quotation #${id.data}.${parsed.data.reason ? ` ${parsed.data.reason}` : ''}`,
        type: 'booking', relatedType: 'quotation', relatedId: id.data, actorId: req.platformUser.id,
        idempotencyKey: `quotation-organizer-decision:${id.data}:${parsed.data.status}:${quote.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id, action: `organizer.quotation_${parsed.data.status}`,
        entityType: 'quotation', entityId: id.data,
        details: { eventId: quote.event_id === null ? null : Number(quote.event_id) },
      });
    });
    return res.json({ data: { id: id.data, status: parsed.data.status } });
  }));
  return router;
}

function createPostgresCustomerRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const taskIdSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
  const customerTaskSchema = z.object({
    title: z.string().trim().min(1).max(160),
  }).strict();
  const customerTaskStatusSchema = z.object({
    status: z.enum(['open', 'completed']),
  }).strict();
  const requireCustomerRole = (req, res, next) => {
    if (req.platformUser?.role !== 'customer') {
      return res.status(403).json({ error: 'Customer access is required.' });
    }
    return next();
  };

  router.get('/overview', requirePlatformUser, asyncHandler(async (req, res) => {
    const result = await database.query(
      `WITH booking_summary AS (
         SELECT COUNT(*)::int AS total_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('requested', 'under_review', 'quoted'))::int AS pending_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress'))::int AS confirmed_bookings,
                COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed_bookings
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1
       ),
       event_summary AS (
         SELECT COUNT(*) FILTER (WHERE e.start_date >= NOW())::int AS upcoming_events,
                COUNT(*) FILTER (WHERE e.status = 'completed')::int AS completed_events
         FROM events e
         WHERE e.organizer_id = $1 AND e.status <> 'cancelled'
       ),
       quotation_summary AS (
         SELECT COUNT(*)::int AS pending_quotations
         FROM quotations q
         LEFT JOIN events e ON e.id = q.event_id
         WHERE (q.customer_id = $1 OR e.organizer_id = $1)
           AND q.status IN ('draft', 'sent', 'revision_requested')
       ),
       message_summary AS (
         SELECT COUNT(*)::int AS unread_messages
         FROM messages m WHERE m.recipient_id = $1 AND m.read_at IS NULL
       ),
       notification_summary AS (
         SELECT COUNT(*)::int AS unread_notifications
         FROM notifications n WHERE n.user_id = $1 AND n.status <> 'read'
       ),
       payment_summary AS (
         SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status IN ('pending', 'authorized')), 0)
                  AS outstanding_payments,
                COUNT(*) FILTER (WHERE p.status = 'paid')::int AS paid_payment_count,
                COALESCE((
                  SELECT json_agg(json_build_object('currency', paid.currency, 'amount', paid.amount) ORDER BY paid.currency)
                  FROM (
                    SELECT COALESCE(NULLIF(BTRIM(paid_payment.currency), ''), 'ETB') AS currency,
                           SUM(paid_payment.amount) AS amount
                    FROM payments paid_payment
                    JOIN bookings paid_booking ON paid_booking.id = paid_payment.booking_id
                    JOIN events paid_event ON paid_event.id = paid_booking.event_id
                    WHERE paid_event.organizer_id = $1 AND paid_payment.status = 'paid'
                    GROUP BY COALESCE(NULLIF(BTRIM(paid_payment.currency), ''), 'ETB')
                  ) paid
                ), '[]'::json) AS total_paid_by_currency
         FROM payments p
         JOIN bookings b ON b.id = p.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1
       ),
       wishlist_summary AS (
         SELECT
           (SELECT COUNT(*) FROM favorites WHERE user_id = $1)
           + (SELECT COUNT(*) FROM customer_service_favorites WHERE user_id = $1)
             AS wishlist_count
       ),
       task_summary AS (
         SELECT COUNT(*) FILTER (WHERE status = 'open')::int AS open_task_count
         FROM customer_dashboard_tasks WHERE user_id = $1
       )
       SELECT booking_summary.*, event_summary.*, quotation_summary.*,
              message_summary.*, notification_summary.*, payment_summary.*,
              wishlist_summary.*, task_summary.*
       FROM booking_summary
       CROSS JOIN event_summary
       CROSS JOIN quotation_summary
       CROSS JOIN message_summary
       CROSS JOIN notification_summary
       CROSS JOIN payment_summary
       CROSS JOIN wishlist_summary
       CROSS JOIN task_summary`,
      [req.platformUser.id],
    );
    const row = result.rows[0];
    return res.json({
      success: true,
      data: {
        totalBookings: Number(row.total_bookings),
        pendingBookings: Number(row.pending_bookings),
        confirmedBookings: Number(row.confirmed_bookings),
        completedBookings: Number(row.completed_bookings),
        completedEvents: Number(row.completed_events),
        upcomingEvents: Number(row.upcoming_events),
        pendingQuotations: Number(row.pending_quotations),
        unreadMessages: Number(row.unread_messages),
        unreadNotifications: Number(row.unread_notifications),
        outstandingPayments: Number(row.outstanding_payments),
        paidPaymentCount: Number(row.paid_payment_count),
        totalPaidByCurrency: row.total_paid_by_currency,
        wishlistCount: Number(row.wishlist_count),
        openTasks: Number(row.open_task_count),
      },
    });
  }));

  router.get('/tasks', requirePlatformUser, requireCustomerRole, asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT id, title, status, created_at, updated_at
       FROM customer_dashboard_tasks
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [req.platformUser.id],
    );
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        title: row.title,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
    });
  }));

  router.post('/tasks', requirePlatformUser, requireCustomerRole, asyncHandler(async (req, res) => {
    const parsed = customerTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Enter a task title up to 160 characters.' });
    }
    const result = await database.query(
      `INSERT INTO customer_dashboard_tasks (user_id, title)
       VALUES ($1, $2)
       RETURNING id, title, status, created_at, updated_at`,
      [req.platformUser.id, parsed.data.title],
    );
    const row = result.rows[0];
    return res.status(201).json({
      success: true,
      data: {
        id: Number(row.id),
        title: row.title,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  }));

  router.patch('/tasks/:id', requirePlatformUser, requireCustomerRole, asyncHandler(async (req, res) => {
    const id = taskIdSchema.safeParse(req.params.id);
    const parsed = customerTaskStatusSchema.safeParse(req.body);
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Choose a valid task status.' });
    }
    const result = await database.query(
      `UPDATE customer_dashboard_tasks
       SET status = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND user_id = $3
       RETURNING id, title, status, created_at, updated_at`,
      [parsed.data.status, id.data, req.platformUser.id],
    );
    const row = result.rows[0];
    if (!row) return res.status(404).json({ error: 'Task not found.' });
    return res.json({
      success: true,
      data: {
        id: Number(row.id),
        title: row.title,
        status: row.status,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    });
  }));

  router.delete('/tasks/:id', requirePlatformUser, requireCustomerRole, asyncHandler(async (req, res) => {
    const id = taskIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid task ID is required.' });
    const result = await database.query(
      'DELETE FROM customer_dashboard_tasks WHERE id = $1 AND user_id = $2 RETURNING id',
      [id.data, req.platformUser.id],
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'Task not found.' });
    return res.status(204).end();
  }));

  router.get('/events', requirePlatformUser, asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT id, title, event_type, description, city, venue, cover_image_url,
              start_date, end_date, budget, guest_count, capacity, notes, status
       FROM events WHERE organizer_id = $1 ORDER BY start_date DESC, id DESC`,
      [req.platformUser.id],
    );
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        title: row.title,
        type: row.event_type,
        description: row.description || '',
        city: row.city || '',
        location: row.city || '',
        venue: row.venue || '',
        coverImage: row.cover_image_url || null,
        date: row.start_date,
        startDate: row.start_date,
        endDate: row.end_date,
        budget: row.budget === null ? null : Number(row.budget),
        guestCount: row.guest_count === null ? null : Number(row.guest_count),
        capacity: row.capacity === null ? null : Number(row.capacity),
        currency: 'ETB',
        notes: row.notes || '',
        status: row.status,
      })),
    });
  }));

  router.get('/favorites', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT vp.id, vp.business_name, vp.city, vp.description, vp.verification_status,
              sc.name AS category
       FROM favorites f JOIN vendor_profiles vp ON vp.id = f.vendor_id
       LEFT JOIN service_categories sc ON sc.id = vp.category_id
       WHERE f.user_id = $1 ORDER BY f.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      name: row.business_name,
      business_name: row.business_name,
      category: row.category || 'General',
      city: row.city || '',
      description: row.description || '',
      verified: row.verification_status === 'verified',
    })) });
  }));

  router.post('/favorites', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const parsed = z.object({ vendorId: z.coerce.number().int().positive() }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'A valid vendor ID is required.' });
    const vendor = await database.query(
      `SELECT id FROM vendor_profiles WHERE id = $1 AND verification_status = 'verified'`,
      [parsed.data.vendorId],
    );
    if (!vendor.rows[0]) return res.status(404).json({ error: 'Verified vendor not found.' });
    const created = await database.query(
      `INSERT INTO favorites (user_id, vendor_id) VALUES ($1, $2)
       ON CONFLICT (user_id, vendor_id) DO NOTHING RETURNING id`,
      [req.platformUser.id, vendor.rows[0].id],
    );
    if (!created.rows[0]) return res.status(409).json({ error: 'Vendor is already saved.' });
    return res.status(201).json({ success: true, data: { id: Number(created.rows[0].id), vendorId: Number(vendor.rows[0].id) } });
  }));

  router.delete('/favorites/:vendorId', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const vendorId = z.coerce.number().int().positive().safeParse(req.params.vendorId);
    if (!vendorId.success) return res.status(400).json({ error: 'Vendor ID is invalid.' });
    const deleted = await database.query(
      'DELETE FROM favorites WHERE user_id = $1 AND vendor_id = $2 RETURNING vendor_id',
      [req.platformUser.id, vendorId.data],
    );
    if (!deleted.rows[0]) return res.status(404).json({ error: 'Saved vendor not found.' });
    return res.status(204).end();
  }));

  router.get('/saved-services', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT s.id, s.title, s.description, s.price,
              COALESCE(NULLIF(BTRIM(s.currency), ''), 'ETB') AS currency,
              vp.business_name, vp.city, sc.name AS category, s.status
       FROM customer_service_favorites f JOIN services s ON s.id = f.service_id
       JOIN vendor_profiles vp ON vp.id = s.vendor_id
       LEFT JOIN service_categories sc ON sc.id = s.category_id
       WHERE f.user_id = $1 AND s.status <> 'archived' AND vp.verification_status = 'verified'
       ORDER BY f.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      title: row.title,
      description: row.description || '',
      price: Number(row.price || 0),
      currency: row.currency,
      vendorName: row.business_name,
      city: row.city || '',
      category: row.category || 'General',
      status: row.status,
    })) });
  }));

  router.post('/saved-services', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const parsed = z.object({ serviceId: z.coerce.number().int().positive() }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'A valid service ID is required.' });
    const service = await database.query(
      `SELECT s.id FROM services s JOIN vendor_profiles vp ON vp.id = s.vendor_id
       WHERE s.id = $1 AND s.status = 'active' AND vp.verification_status = 'verified'`,
      [parsed.data.serviceId],
    );
    if (!service.rows[0]) return res.status(404).json({ error: 'Published service not found.' });
    const created = await database.query(
      `INSERT INTO customer_service_favorites (user_id, service_id) VALUES ($1, $2)
       ON CONFLICT (user_id, service_id) DO NOTHING RETURNING id`,
      [req.platformUser.id, service.rows[0].id],
    );
    if (!created.rows[0]) return res.status(409).json({ error: 'Service is already saved.' });
    return res.status(201).json({ data: { id: Number(created.rows[0].id), serviceId: Number(service.rows[0].id) } });
  }));

  router.delete('/saved-services/:serviceId', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const serviceId = z.coerce.number().int().positive().safeParse(req.params.serviceId);
    if (!serviceId.success) return res.status(400).json({ error: 'Service ID is invalid.' });
    const deleted = await database.query(
      'DELETE FROM customer_service_favorites WHERE user_id = $1 AND service_id = $2 RETURNING service_id',
      [req.platformUser.id, serviceId.data],
    );
    if (!deleted.rows[0]) return res.status(404).json({ error: 'Saved service not found.' });
    return res.status(204).end();
  }));

  router.get('/messages', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT m.id, m.booking_id, m.sender_id, m.recipient_id, m.subject, m.body, m.read_at, m.created_at,
              u.full_name AS sender, e.id AS event_id, e.title AS event_title, vp.business_name AS vendor_name
       FROM messages m JOIN users u ON u.id = m.sender_id
       JOIN bookings b ON b.id = m.booking_id JOIN events e ON e.id = b.event_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE e.organizer_id = $1 AND (m.sender_id = $1 OR m.recipient_id = $1)
       ORDER BY m.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      bookingId: Number(row.booking_id),
      eventId: Number(row.event_id),
      event: row.event_title,
      vendor: row.vendor_name,
      senderId: Number(row.sender_id),
      recipientId: Number(row.recipient_id),
      sender: row.sender,
      subject: row.subject || '',
      body: row.body,
      read: Boolean(row.read_at),
      createdAt: row.created_at,
    })) });
  }));

  router.post('/messages', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      bookingId: z.coerce.number().int().positive(),
      body: z.string().trim().min(1).max(4000),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message details are invalid.' });
    const booking = await database.query(
      `SELECT b.id, e.title AS event_title, vp.user_id AS vendor_user_id
       FROM bookings b JOIN events e ON e.id = b.event_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE b.id = $1 AND e.organizer_id = $2 AND b.status NOT IN ('cancelled', 'rejected')`,
      [parsed.data.bookingId, req.platformUser.id],
    );
    if (!booking.rows[0]) return res.status(404).json({ error: 'Active booking not found.' });
    const record = booking.rows[0];
    const messageId = await database.inTransaction(async (tx) => {
      const created = await tx.query(
        `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [req.platformUser.id, record.vendor_user_id, record.id, `Question about ${record.event_title}`.slice(0, 180), parsed.data.body],
      );
      const id = Number(created.rows[0].id);
      await notify(tx, {
        userId: record.vendor_user_id,
        title: 'New customer message',
        message: `New message about ${record.event_title}.`,
        type: 'booking',
        relatedType: 'booking',
        relatedId: record.id,
        actorId: req.platformUser.id,
        idempotencyKey: `customer-message:${id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'customer.message_sent',
        entityType: 'booking',
        entityId: record.id,
        details: { messageId: id },
      });
      return id;
    });
    return res.status(201).json({ data: { id: messageId, bookingId: Number(record.id), status: 'sent' } });
  }));

  router.post('/messages/:id/read', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid message ID is required.' });
    const updated = await database.query(
      `UPDATE messages m SET read_at = COALESCE(m.read_at, NOW())
       FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE m.id = $1 AND m.recipient_id = $2 AND m.booking_id = b.id AND e.organizer_id = $2
       RETURNING m.id`,
      [id.data, req.platformUser.id],
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Message not found.' });
    return res.json({ data: { id: id.data, read: true } });
  }));

  router.get('/notifications', requirePlatformUser, requirePermission('notifications.view_own'), asyncHandler(async (req, res) => {
    const [result, unreadCount] = await Promise.all([
      database.query(
        `SELECT id, title, message, notification_type, related_entity_type, related_entity_id, status, created_at
         FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [req.platformUser.id],
      ),
      database.query(
        `SELECT COUNT(*)::integer AS total
         FROM notifications WHERE user_id = $1 AND status <> 'read'`,
        [req.platformUser.id],
      ),
    ]);
    return res.json({ success: true, unreadCount: Number(unreadCount.rows[0].total), data: result.rows.map((row) => ({
      id: Number(row.id),
      title: row.title,
      message: row.message,
      type: row.notification_type,
      relatedType: row.related_entity_type,
      relatedId: row.related_entity_id,
      read: row.status === 'read',
      status: row.status,
      createdAt: row.created_at,
    })) });
  }));

  router.post('/notifications/:id/read', requirePlatformUser, requirePermission('notifications.view_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid notification ID is required.' });
    const exists = await database.inTransaction(async (tx) => {
      const changed = await tx.query(
        `UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND user_id = $2 AND status <> 'read' RETURNING id`,
        [id.data, req.platformUser.id],
      );
      if (changed.rows[0]) {
        await tx.query(
          `INSERT INTO notification_history (notification_id, actor_id, action)
           VALUES ($1, $2, 'read')`,
          [id.data, req.platformUser.id],
        );
        return true;
      }
      const existing = await tx.query('SELECT id FROM notifications WHERE id = $1 AND user_id = $2', [id.data, req.platformUser.id]);
      return Boolean(existing.rows[0]);
    });
    if (!exists) return res.status(404).json({ error: 'Notification not found.' });
    return res.json({ data: { id: id.data, read: true } });
  }));

  router.post('/notifications/read-all', requirePlatformUser, requirePermission('notifications.view_own'), asyncHandler(async (req, res) => {
    const result = await database.inTransaction(async (tx) => tx.query(
      `WITH changed AS (
         UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, NOW())
         WHERE user_id = $1 AND status <> 'read' RETURNING id
       ), history AS (
         INSERT INTO notification_history (notification_id, actor_id, action)
         SELECT id, $1, 'read' FROM changed RETURNING notification_id
       )
       SELECT COUNT(*)::integer AS changed FROM changed`,
      [req.platformUser.id],
    ));
    return res.json({ data: { changed: Number(result.rows[0].changed) } });
  }));

  router.get('/reviews', requirePlatformUser, requirePermission('reviews.view'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT r.id, r.booking_id, r.rating, r.comment, r.status, r.created_at,
              b.vendor_id, vp.business_name AS vendor_name
       FROM reviews r JOIN bookings b ON b.id = r.booking_id
       JOIN events e ON e.id = b.event_id JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE e.organizer_id = $1 ORDER BY r.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      bookingId: Number(row.booking_id),
      vendorId: Number(row.vendor_id),
      vendorName: row.vendor_name,
      rating: Number(row.rating),
      comment: row.comment || '',
      status: row.status,
      createdAt: row.created_at,
    })) });
  }));

  router.post('/reviews', requirePlatformUser, requirePermission('reviews.create'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      bookingId: z.coerce.number().int().positive(),
      rating: z.coerce.number().int().min(1).max(5),
      comment: z.string().trim().max(2000).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Review details are invalid.' });
    try {
      const review = await database.inTransaction(async (tx) => {
        const booking = await tx.query(
          `SELECT b.id, b.status, e.organizer_id FROM bookings b
           JOIN events e ON e.id = b.event_id WHERE b.id = $1 FOR UPDATE`,
          [parsed.data.bookingId],
        );
        const record = booking.rows[0];
        if (!record || Number(record.organizer_id) !== Number(req.platformUser.id)) {
          throw httpError('Booking not found.', 404);
        }
        if (record.status !== 'completed') {
          throw httpError('Reviews can only be submitted for completed bookings.', 409);
        }
        const existing = await tx.query('SELECT id FROM reviews WHERE booking_id = $1 LIMIT 1', [record.id]);
        if (existing.rows[0]) throw httpError('A review has already been submitted for this booking.', 409);
        const created = await tx.query(
          `INSERT INTO reviews (booking_id, rating, comment, status)
           VALUES ($1, $2, $3, 'published') RETURNING id`,
          [record.id, parsed.data.rating, parsed.data.comment || null],
        );
        const reviewId = Number(created.rows[0].id);
        await tx.query(
          `INSERT INTO review_history (review_id, actor_id, action, to_status)
           VALUES ($1, $2, 'created', 'published')`,
          [reviewId, req.platformUser.id],
        );
        await audit(tx, req, {
          actorId: req.platformUser.id,
          action: 'review.created',
          entityType: 'review',
          entityId: reviewId,
          details: { bookingId: Number(record.id), rating: parsed.data.rating },
        });
        return { id: reviewId, bookingId: Number(record.id), rating: parsed.data.rating, status: 'published' };
      });
      return res.status(201).json({ success: true, data: review });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }));

  router.get('/payments', requirePlatformUser, asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT p.id, p.booking_id, p.amount,
              COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB') AS currency,
              p.provider, p.provider_reference, p.status, p.created_at,
              b.service_description, e.title AS event_title
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE e.organizer_id = $1 ORDER BY p.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      bookingId: Number(row.booking_id),
      reference: row.provider_reference || `PAY-${String(row.id).padStart(6, '0')}`,
      provider: row.provider || null,
      status: row.status,
      amount: Number(row.amount || 0),
      currency: row.currency,
      service: row.service_description,
      event: row.event_title,
      date: row.created_at,
    })) });
  }));

  router.get('/payments/:id', requirePlatformUser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Payment ID is invalid.' });
    const paymentResult = await database.query(
      `SELECT p.id, p.booking_id, p.amount,
              COALESCE(NULLIF(BTRIM(p.currency), ''), 'ETB') AS currency,
              p.provider, p.provider_reference, p.status, p.created_at,
              b.service_description, e.title AS event_title
       FROM payments p JOIN bookings b ON b.id = p.booking_id
       JOIN events e ON e.id = b.event_id
       WHERE p.id = $1 AND e.organizer_id = $2`,
      [id.data, req.platformUser.id],
    );
    const row = paymentResult.rows[0];
    if (!row) return res.status(404).json({ error: 'Payment not found.' });
    const [refunds, history] = await Promise.all([
      database.query(
        `SELECT id, amount, currency, reason, status, decision_reason, created_at, decided_at, processed_at
         FROM refund_requests WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [id.data],
      ),
      database.query(
        `SELECT id, refund_id, action, from_status, to_status, created_at
         FROM payment_history WHERE payment_id = $1 ORDER BY created_at DESC, id DESC`,
        [id.data],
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
          amount: Number(row.amount || 0),
          currency: row.currency,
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

  router.get('/refunds', requirePlatformUser, asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT r.id, r.payment_id, r.amount,
              COALESCE(NULLIF(BTRIM(r.currency), ''), 'ETB') AS currency,
              r.reason, r.status, r.decision_reason, r.created_at, r.decided_at,
              p.provider_reference
       FROM refund_requests r JOIN payments p ON p.id = r.payment_id
       JOIN bookings b ON b.id = p.booking_id JOIN events e ON e.id = b.event_id
       WHERE e.organizer_id = $1 ORDER BY r.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      id: Number(row.id),
      paymentId: Number(row.payment_id),
      reference: row.provider_reference || null,
      amount: Number(row.amount),
      currency: row.currency,
      reason: row.reason,
      status: row.status,
      decisionReason: row.decision_reason || null,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
    })) });
  }));

  router.post('/payments/:id/refunds', requirePlatformUser, asyncHandler(async (req, res) => {
    const paymentId = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      amount: z.union([z.string().trim().max(13), z.number().finite()]),
      reason: z.string().trim().min(5).max(500)
        .refine(isSafePostgresFinancialNote, 'Do not include card data or payment credentials.'),
      idempotencyKey: z.string().uuid(),
    }).strict().safeParse(req.body);
    if (!paymentId.success || !parsed.success) {
      return res.status(400).json({ error: 'A valid payment ID, refund amount, reason, and idempotency key are required.' });
    }
    const result = await createPostgresRefundRequest(database, {
      paymentId: paymentId.data,
      requesterId: req.platformUser.id,
      ...parsed.data,
      ip: req.ip,
    });
    return res.status(result.duplicate ? 200 : 201).json({ success: true, data: result });
  }));

  const customerHistoryCriteria = (userId, filters) => {
    const values = [userId];
    const conditions = ['e.organizer_id = $1', "b.status IN ('completed', 'cancelled', 'rejected', 'accepted', 'quoted', 'under_review', 'requested')"];
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (filters.status) conditions.push(`b.status = ${bind(filters.status)}`);
    if (filters.dateFrom) conditions.push(`e.start_date >= ${bind(filters.dateFrom)}::date`);
    if (filters.dateTo) conditions.push(`e.start_date < (${bind(filters.dateTo)}::date + INTERVAL '1 day')`);
    if (filters.search) {
      conditions.push(`CONCAT('BK-', LPAD(b.id::text, 6, '0'), ' ', b.id, ' ', e.title, ' ',
        vp.business_name, ' ', COALESCE(s.title, b.service_description)) ILIKE ${bind(`%${filters.search}%`)}`);
    }
    return { values, where: conditions.join(' AND ') };
  };
  const customerBookingCriteria = (userId, filters) => {
    const values = [userId];
    const conditions = ['e.organizer_id = $1'];
    const statusGroups = {
      pending_group: ['requested', 'under_review', 'quoted'],
      confirmed_group: ['accepted', 'confirmed', 'in_progress'],
      completed_group: ['completed'],
      cancelled_group: ['cancelled'],
    };
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (filters.status) {
      const group = statusGroups[filters.status];
      conditions.push(group
        ? `b.status = ANY(${bind(group)}::varchar[])`
        : `b.status = ${bind(filters.status)}`);
    }
    if (filters.dateFrom) conditions.push(`COALESCE(b.scheduled_date, e.start_date) >= ${bind(filters.dateFrom)}::date`);
    if (filters.dateTo) conditions.push(`COALESCE(b.scheduled_date, e.start_date) < (${bind(filters.dateTo)}::date + INTERVAL '1 day')`);
    if (filters.eventId) conditions.push(`e.id = ${bind(filters.eventId)}`);
    if (filters.providerId) conditions.push(`vp.id = ${bind(filters.providerId)}`);
    if (filters.search) {
      conditions.push(`CONCAT('BK-', LPAD(b.id::text, 6, '0')) ILIKE ${bind(`%${filters.search}%`)}`);
    }
    return { values, where: conditions.join(' AND ') };
  };
  const customerBookingSorts = {
    date_desc: 'COALESCE(b.scheduled_date, e.start_date) DESC, b.id DESC',
    date_asc: 'COALESCE(b.scheduled_date, e.start_date) ASC, b.id ASC',
    amount_desc: 'b.quoted_amount DESC, b.id DESC',
    amount_asc: 'b.quoted_amount ASC, b.id ASC',
    status_asc: 'b.status ASC, COALESCE(b.scheduled_date, e.start_date) DESC, b.id DESC',
  };
  const bookingRowsForCustomer = async (userId, id = null, historyFilters = null, bookingFilters = null) => {
    const criteria = bookingFilters
      ? customerBookingCriteria(userId, bookingFilters)
      : historyFilters
        ? customerHistoryCriteria(userId, historyFilters)
      : { values: [userId], where: 'e.organizer_id = $1' };
    if (id !== null) {
      criteria.values.push(id);
      criteria.where += ` AND b.id = $${criteria.values.length}`;
    }
    const pagedFilters = bookingFilters || historyFilters;
    const pagination = pagedFilters ? (() => {
      criteria.values.push(pagedFilters.limit, (pagedFilters.page - 1) * pagedFilters.limit);
      return `LIMIT $${criteria.values.length - 1} OFFSET $${criteria.values.length}`;
    })() : '';
    const result = await database.query(
      `SELECT b.id, b.event_id, b.vendor_id, b.service_description, b.quoted_amount,
              COALESCE(NULLIF(BTRIM(b.currency), ''), 'ETB') AS currency, b.service_id,
              b.scheduled_date, b.status, b.moderation_reason, b.created_at,
              e.title AS event_title, e.event_type, e.description AS event_description,
              e.start_date AS event_start_date, e.city AS event_city, e.venue AS event_venue,
              e.cover_image_url AS event_cover_image_url,
              e.budget AS event_budget, e.guest_count AS event_guest_count, e.notes AS event_notes,
              u.full_name AS customer_name, vp.business_name AS vendor_name,
              provider.email AS provider_email, provider.phone AS provider_phone,
              s.title AS service_title,
              (SELECT '/api/platform/services/' || b.service_id::text || '/media/' || vm.id::text
               FROM vendor_media vm
               WHERE vm.service_id = b.service_id AND vm.vendor_id = b.vendor_id AND vm.media_type = 'service'
               ORDER BY vm.created_at DESC, vm.id DESC LIMIT 1) AS service_image_url,
              (SELECT p.status FROM payments p WHERE p.booking_id = b.id ORDER BY p.created_at DESC, p.id DESC LIMIT 1) AS payment_status,
              COALESCE((
                SELECT SUM(p.amount - COALESCE((
                  SELECT SUM(r.amount) FROM refund_requests r
                  WHERE r.payment_id = p.id AND r.status = 'succeeded'
                ), 0))
                FROM payments p
                WHERE p.booking_id = b.id AND p.status IN ('paid', 'partially_refunded')
              ), 0) AS payment_total_paid,
              COALESCE((
                SELECT SUM(p.amount) FROM payments p
                WHERE p.booking_id = b.id AND p.status IN ('pending', 'authorized')
              ), 0) AS payment_total_pending,
              (b.status = 'completed' AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id)) AS can_review,
              EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id) AS has_review
       FROM bookings b JOIN events e ON e.id = b.event_id
       JOIN users u ON u.id = e.organizer_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       JOIN users provider ON provider.id = vp.user_id
       LEFT JOIN services s ON s.id = b.service_id
       WHERE ${criteria.where}
       ORDER BY ${bookingFilters
    ? customerBookingSorts[bookingFilters.sort]
    : historyFilters ? 'COALESCE(b.scheduled_date, e.start_date) DESC, b.id DESC' : 'b.created_at DESC, b.id DESC'}
       ${pagination}`,
      criteria.values,
    );
    return result.rows;
  };
  const mapCustomerBooking = (row, settings) => {
    const scheduledDate = row.scheduled_date || row.event_start_date;
    const cutoff = Number(settings.booking_cancellation_cutoff_hours ?? 24);
    const rescheduleCutoff = Number(settings.booking_reschedule_cutoff_hours ?? 24);
    const settingEnabled = settings.booking_rescheduling_enabled !== false
      && settings.booking_rescheduling_enabled !== 'false'
      && settings.booking_rescheduling_enabled !== '0';
    const inFuture = scheduledDate && new Date(scheduledDate) > new Date();
    const remainingHours = inFuture ? (new Date(scheduledDate).getTime() - Date.now()) / 3600000 : -1;
    const booking = mapBookingRecord({
      ...row,
    event_start_date: String(row.event_start_date).slice(0, 10),
    });
    return {
      ...booking,
      serviceTitle: String(row.service_title || row.service_description || '').trim(),
      serviceDescription: row.service_description || '',
      serviceImageUrl: row.service_image_url || null,
      serviceId: row.service_id === null ? null : Number(row.service_id),
      scheduledDate,
      eventCoverImageUrl: row.event_cover_image_url || null,
      eventCity: row.event_city || null,
      eventVenue: row.event_venue || null,
      eventType: row.event_type || null,
      eventDescription: row.event_description || null,
      eventBudget: row.event_budget === null ? null : Number(row.event_budget),
      eventGuestCount: row.event_guest_count === null ? null : Number(row.event_guest_count),
      eventNotes: row.event_notes || null,
      location: [row.event_venue, row.event_city].filter(Boolean).join(', ') || null,
      paymentStatus: row.payment_status || 'unpaid',
      paidAmount: Number(row.payment_total_paid || 0),
      pendingPaymentAmount: Number(row.payment_total_pending || 0),
      balanceDue: Math.max(0, Number(row.quoted_amount || 0)
        - Number(row.payment_total_paid || 0)
        - Number(row.payment_total_pending || 0)),
      canReview: Boolean(row.can_review),
      hasReview: Boolean(row.has_review),
      canCancel: ['requested', 'under_review', 'quoted', 'accepted'].includes(row.status)
        && remainingHours > cutoff,
      canReschedule: ['requested', 'quoted', 'accepted'].includes(row.status)
        && settingEnabled && remainingHours > rescheduleCutoff,
      providerEmail: row.provider_email || null,
      providerPhone: row.provider_phone || null,
      notes: row.moderation_reason || row.event_notes || null,
    };
  };

  const bookingDateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDateOnly);
  const customerBookingsQuery = z.object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(10),
    status: z.enum(['pending_group', 'confirmed_group', 'completed_group', 'cancelled_group', 'requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress', 'completed', 'cancelled', 'rejected']).optional(),
    dateFrom: bookingDateOnly.optional(),
    dateTo: bookingDateOnly.optional(),
    eventId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    providerId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
    search: z.string().trim().max(120).optional(),
    sort: z.enum(['date_desc', 'date_asc', 'amount_desc', 'amount_asc', 'status_asc']).default('date_desc'),
  }).strict();

  router.get('/bookings', requirePlatformUser, requireCustomerRole, requirePermission('bookings.view_own'), asyncHandler(async (req, res) => {
    const parsed = customerBookingsQuery.safeParse(req.query);
    if (!parsed.success || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Booking filters are invalid.' });
    }
    const filters = parsed.data;
    const criteria = customerBookingCriteria(req.platformUser.id, filters);
    const [rows, count, summary, settings, events, providers] = await Promise.all([
      bookingRowsForCustomer(req.platformUser.id, null, null, filters),
      database.query(
        `SELECT COUNT(*)::int AS total
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE ${criteria.where}`,
        criteria.values,
      ),
      database.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE b.status IN ('requested', 'under_review', 'quoted'))::int AS pending,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress'))::int AS confirmed,
                COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed,
                COUNT(*) FILTER (WHERE b.status = 'cancelled')::int AS cancelled,
                COUNT(*) FILTER (WHERE b.status IN ('completed', 'cancelled'))::int AS completed_cancelled
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1`,
        [req.platformUser.id],
      ),
      loadSystemSettings(database, ['booking_cancellation_cutoff_hours', 'booking_reschedule_cutoff_hours', 'booking_rescheduling_enabled']),
      database.query(
        `SELECT DISTINCT e.id, e.title
         FROM events e JOIN bookings b ON b.event_id = e.id
         WHERE e.organizer_id = $1 ORDER BY e.title ASC, e.id ASC`,
        [req.platformUser.id],
      ),
      database.query(
        `SELECT DISTINCT vp.id, vp.business_name
         FROM vendor_profiles vp JOIN bookings b ON b.vendor_id = vp.id
         JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1 ORDER BY vp.business_name ASC, vp.id ASC`,
        [req.platformUser.id],
      ),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    const totalPages = Math.ceil(total / filters.limit);
    return res.json({
      success: true,
      data: rows.map((row) => mapCustomerBooking(row, settings)),
      pagination: { page: filters.page, limit: filters.limit, total, totalPages },
      summary: Object.fromEntries(Object.entries(summary.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
      filterOptions: {
        events: events.rows.map((row) => ({ id: Number(row.id), title: row.title })),
        providers: providers.rows.map((row) => ({ id: Number(row.id), name: row.business_name })),
      },
    });
  }));

  router.get('/history', requirePlatformUser, requireCustomerRole, requirePermission('bookings.view_own'), asyncHandler(async (req, res) => {
    const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(validDateOnly);
    const parsed = z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(50).default(10),
      status: z.enum(['completed', 'cancelled', 'rejected', 'accepted', 'quoted', 'under_review', 'requested']).optional(),
      dateFrom: dateOnly.optional(),
      dateTo: dateOnly.optional(),
      search: z.string().trim().max(120).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success || (parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo)) {
      return res.status(400).json({ error: 'Booking history filters are invalid.' });
    }
    const filters = parsed.data;
    const criteria = customerHistoryCriteria(req.platformUser.id, filters);
    const [count, rows, settings] = await Promise.all([
      database.query(
        `SELECT COUNT(*) AS total FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         LEFT JOIN services s ON s.id = b.service_id
         WHERE ${criteria.where}`,
        criteria.values,
      ),
      bookingRowsForCustomer(req.platformUser.id, null, filters),
      loadSystemSettings(database, ['booking_cancellation_cutoff_hours', 'booking_reschedule_cutoff_hours', 'booking_rescheduling_enabled']),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    const totalPages = Math.ceil(total / filters.limit);
    return res.json({
      success: true,
      data: rows.map((row) => mapCustomerBooking(row, settings)),
      pagination: { page: filters.page, limit: filters.limit, total, totalPages },
    });
  }));

  router.get('/bookings/:id', requirePlatformUser, requireCustomerRole, requirePermission('bookings.view_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Booking ID is invalid.' });
    const [rows, settings] = await Promise.all([
      bookingRowsForCustomer(req.platformUser.id, id.data),
      loadSystemSettings(database, ['booking_cancellation_cutoff_hours', 'booking_reschedule_cutoff_hours', 'booking_rescheduling_enabled']),
    ]);
    if (!rows[0]) return res.status(404).json({ error: 'Booking not found.' });
    const [history, payment] = await Promise.all([
      database.query(
        `SELECT action, from_status, to_status, reason, details, created_at
         FROM booking_history WHERE booking_id = $1 ORDER BY created_at ASC, id ASC`,
        [id.data],
      ),
      database.query(
        `SELECT MAX(COALESCE(verified_at, created_at)) AS paid_at
         FROM payments
         WHERE booking_id = $1 AND status IN ('paid', 'partially_refunded', 'refunded')`,
        [id.data],
      ),
    ]);
    const booking = mapCustomerBooking(rows[0], settings);
    const statusHistory = history.rows;
    const acceptedEntry = statusHistory.find((entry) => (
      ['accepted', 'confirmed', 'in_progress', 'completed'].includes(entry.to_status)
    ));
    const completedEntry = statusHistory.find((entry) => entry.to_status === 'completed');
    const accepted = Boolean(acceptedEntry)
      || ['accepted', 'confirmed', 'in_progress', 'completed'].includes(booking.status);
    const paid = Number(booking.paidAmount) > 0
      || ['paid', 'partially_refunded', 'refunded'].includes(booking.paymentStatus);
    const completed = Boolean(completedEntry) || booking.status === 'completed';
    const timeline = [
      { key: 'requested', label: 'Requested', completed: true, at: booking.createdAt },
      { key: 'accepted', label: 'Accepted', completed: accepted, at: acceptedEntry?.created_at || null },
      { key: 'paid', label: 'Paid', completed: paid, at: payment.rows[0]?.paid_at || null },
      { key: 'completed', label: 'Completed', completed, at: completedEntry?.created_at || null },
    ];
    return res.json({
      success: true,
      data: {
        ...booking,
        providerContact: {
          email: booking.providerEmail,
          phone: booking.providerPhone,
        },
        timeline,
        statusHistory: statusHistory.map((entry) => ({
          action: entry.action,
          fromStatus: entry.from_status,
          toStatus: entry.to_status,
          reason: entry.reason || null,
          details: entry.details || null,
          createdAt: entry.created_at,
        })),
      },
    });
  }));

  router.post('/bookings/:id/cancel', requirePlatformUser, requireCustomerRole, requirePermission('bookings.cancel_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      reason: z.string().trim().min(5).max(500),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Provide a valid booking ID and cancellation reason.' });
    }

    const result = await database.inTransaction(async (tx) => {
      const booking = rowsOf(await tx.query(
        `SELECT b.id, b.status, b.vendor_id, b.scheduled_date, e.start_date, e.title AS event_title,
                e.organizer_id, vp.user_id AS vendor_user_id
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE b.id = $1 AND e.organizer_id = $2 FOR UPDATE OF b`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      if (!['requested', 'under_review', 'quoted', 'accepted'].includes(booking.status)) {
        throw httpError('This booking cannot be cancelled in its current status.', 409);
      }
      const scheduledDate = booking.scheduled_date || booking.start_date;
      const settings = await loadSystemSettings(tx, ['booking_cancellation_cutoff_hours']);
      const cutoffHours = Number(settings.booking_cancellation_cutoff_hours ?? 24);
      if (!scheduledDate || new Date(scheduledDate).getTime() - Date.now() <= cutoffHours * 3600000) {
        throw httpError('This booking is inside the configured cancellation cutoff.', 409);
      }
      await tx.query(
        `UPDATE bookings SET status = 'cancelled', moderation_reason = $1 WHERE id = $2`,
        [parsed.data.reason, booking.id],
      );
      if (booking.status === 'accepted') {
        await releaseBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate });
      }
      await tx.query(
        `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, reason)
         VALUES ($1, $2, 'status_changed', $3, 'cancelled', $4)`,
        [booking.id, req.platformUser.id, booking.status, parsed.data.reason],
      );
      await notify(tx, {
        userId: booking.vendor_user_id,
        title: 'Booking cancelled',
        message: `The customer cancelled the booking for ${booking.event_title}. Reason: ${parsed.data.reason}`,
        type: 'booking',
        relatedType: 'booking',
        relatedId: booking.id,
        actorId: req.platformUser.id,
        idempotencyKey: `booking:${booking.id}:cancelled:${booking.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'customer.booking_cancelled',
        entityType: 'booking',
        entityId: booking.id,
        details: { previousStatus: booking.status, reason: parsed.data.reason },
      });
      return { id: Number(booking.id), status: 'cancelled' };
    });
    return res.json({ success: true, data: result });
  }));

  router.post('/bookings/:id/reschedule-request', requirePlatformUser, requireCustomerRole, requirePermission('bookings.cancel_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
      reason: z.string().trim().min(5).max(500),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Provide a valid requested date and rescheduling reason.' });
    }
    const [year, month, day, hour, minute] = parsed.data.scheduledDate.split(/[-T:]/).map(Number);
    const requestedDate = new Date(year, month - 1, day, hour, minute);
    if (requestedDate.getFullYear() !== year || requestedDate.getMonth() !== month - 1
      || requestedDate.getDate() !== day || requestedDate.getHours() !== hour
      || requestedDate.getMinutes() !== minute || requestedDate <= new Date()) {
      return res.status(400).json({ error: 'Enter a valid future booking date and time.' });
    }
    const requestedDateValue = `${parsed.data.scheduledDate.replace('T', ' ')}:00`;
    const result = await database.inTransaction(async (tx) => {
      const booking = rowsOf(await tx.query(
        `SELECT b.id, b.status, b.vendor_id, b.scheduled_date, e.start_date, e.title AS event_title,
                e.organizer_id, vp.user_id AS vendor_user_id
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE b.id = $1 AND e.organizer_id = $2 FOR UPDATE OF b`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      const settings = await loadSystemSettings(tx, ['booking_rescheduling_enabled', 'booking_reschedule_cutoff_hours']);
      if (settings.booking_rescheduling_enabled === false || settings.booking_rescheduling_enabled === 'false'
        || settings.booking_rescheduling_enabled === '0') {
        throw httpError('Booking rescheduling is disabled by the current system policy.', 409);
      }
      if (!['requested', 'quoted', 'accepted'].includes(booking.status)) {
        throw httpError('This booking cannot be rescheduled in its current status.', 409);
      }
      const previousDate = booking.scheduled_date || booking.start_date;
      const cutoffHours = Number(settings.booking_reschedule_cutoff_hours ?? 24);
      if (!previousDate || new Date(previousDate).getTime() - Date.now() <= cutoffHours * 3600000) {
        throw httpError('This booking is inside the configured rescheduling cutoff.', 409);
      }
      if (new Date(previousDate).getTime() === requestedDate.getTime()) {
        throw httpError('Choose a different date and time for your request.', 409);
      }
      await checkBookingDateAvailability(tx, {
        vendorId: booking.vendor_id,
        bookingId: booking.id,
        scheduledDate: requestedDateValue,
      });
      await tx.query(
        `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, reason, details)
         VALUES ($1, $2, 'reschedule_requested', $3, $3, $4, $5::jsonb)`,
        [booking.id, req.platformUser.id, booking.status, parsed.data.reason,
          JSON.stringify({ requestedDate: requestedDateValue })],
      );
      await notify(tx, {
        userId: booking.vendor_user_id,
        title: 'Reschedule requested',
        message: `The customer requested a new date for ${booking.event_title}: ${requestedDateValue}. ${parsed.data.reason}`,
        type: 'booking',
        relatedType: 'booking',
        relatedId: booking.id,
        actorId: req.platformUser.id,
        idempotencyKey: `booking:${booking.id}:reschedule-request:${requestedDateValue}:${booking.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'customer.booking_reschedule_requested',
        entityType: 'booking',
        entityId: booking.id,
        details: { requestedDate: requestedDateValue, reason: parsed.data.reason },
      });
      return { id: Number(booking.id), status: booking.status, requestedDate: requestedDateValue };
    });
    return res.status(201).json({ success: true, data: result });
  }));

  router.patch('/bookings/:id/reschedule', requirePlatformUser, requireCustomerRole, requirePermission('bookings.cancel_own'), asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      scheduledDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
      reason: z.string().trim().min(5).max(500),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: 'Provide a valid booking date and rescheduling reason.' });
    }
    const [year, month, day, hour, minute] = parsed.data.scheduledDate.split(/[-T:]/).map(Number);
    const localDate = new Date(year, month - 1, day, hour, minute);
    if (localDate.getFullYear() !== year || localDate.getMonth() !== month - 1
      || localDate.getDate() !== day || localDate.getHours() !== hour
      || localDate.getMinutes() !== minute || localDate <= new Date()) {
      return res.status(400).json({ error: 'Enter a valid future booking date and time.' });
    }
    const scheduledDate = `${parsed.data.scheduledDate.replace('T', ' ')}:00`;
    const result = await database.inTransaction(async (tx) => {
      const booking = rowsOf(await tx.query(
        `SELECT b.id, b.status, b.vendor_id, b.scheduled_date, e.start_date, e.title AS event_title,
                e.organizer_id, vp.user_id AS vendor_user_id, vp.business_name AS vendor_name
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE b.id = $1 AND e.organizer_id = $2 FOR UPDATE OF b`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!booking) throw httpError('Booking not found.', 404);
      await lockBookingVendor(tx, booking.vendor_id);
      const settings = await loadSystemSettings(tx, ['booking_rescheduling_enabled', 'booking_reschedule_cutoff_hours']);
      if (settings.booking_rescheduling_enabled === false || settings.booking_rescheduling_enabled === 'false'
        || settings.booking_rescheduling_enabled === '0') {
        throw httpError('Booking rescheduling is disabled by the current system policy.', 409);
      }
      if (!['requested', 'quoted', 'accepted'].includes(booking.status)) {
        throw httpError('This booking cannot be rescheduled in its current status.', 409);
      }
      const previousDate = booking.scheduled_date || booking.start_date;
      if (!previousDate || new Date(previousDate) <= new Date()) {
        throw httpError('A booking cannot be rescheduled after its scheduled date.', 409);
      }
      if (new Date(previousDate).getTime() === localDate.getTime()) {
        throw httpError('Choose a different date to reschedule this booking.', 409);
      }
      const cutoffHours = Number(settings.booking_reschedule_cutoff_hours ?? 24);
      if (new Date(previousDate).getTime() - Date.now() <= cutoffHours * 3600000) {
        throw httpError('This booking is inside the configured rescheduling cutoff.', 409);
      }
      const availability = await checkBookingDateAvailability(tx, {
        vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate,
      });
      if (booking.status === 'accepted') {
        await reserveBookingDate(tx, { vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate, availability });
      }
      await tx.query(
        'UPDATE bookings SET scheduled_date = $1, moderation_reason = $2 WHERE id = $3',
        [scheduledDate, parsed.data.reason, booking.id],
      );
      const previousDateDay = previousDate instanceof Date
        ? previousDate.toISOString().slice(0, 10)
        : String(previousDate).slice(0, 10);
      if (booking.status === 'accepted'
        && previousDateDay !== parsed.data.scheduledDate.slice(0, 10)) {
        await releaseBookingDate(tx, {
          vendorId: booking.vendor_id, bookingId: booking.id, scheduledDate: previousDate,
        });
      }
      await tx.query(
        `INSERT INTO booking_history (booking_id, actor_id, action, from_status, to_status, reason, details)
         VALUES ($1, $2, 'rescheduled', $3, $3, $4, $5::jsonb)`,
        [booking.id, req.platformUser.id, booking.status, parsed.data.reason,
          JSON.stringify({ from: previousDate, to: scheduledDate })],
      );
      await notify(tx, {
        userId: booking.vendor_user_id, title: 'Booking rescheduled',
        message: `The customer rescheduled ${booking.event_title} to ${scheduledDate}. ${parsed.data.reason}`,
        type: 'booking', relatedType: 'booking', relatedId: booking.id, actorId: req.platformUser.id,
        idempotencyKey: `booking:${booking.id}:rescheduled:${scheduledDate}:${booking.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id, action: 'customer.booking_rescheduled', entityType: 'booking',
        entityId: booking.id, details: { from: previousDate, to: scheduledDate, reason: parsed.data.reason },
      });
      return { id: Number(booking.id), scheduled_date: scheduledDate, status: booking.status };
    });
    return res.json({ data: result });
  }));

  router.get('/quotations', requirePlatformUser, asyncHandler(async (req, res) => {
    const rows = rowsOf(await database.query(
      `SELECT q.*, vp.business_name AS vendor_name, e.title AS event_title
       FROM quotations q JOIN vendor_profiles vp ON vp.id = q.vendor_id
       LEFT JOIN events e ON e.id = q.event_id
       WHERE q.customer_id = $1 OR e.organizer_id = $1 ORDER BY q.created_at DESC`,
      [req.platformUser.id],
    ));
    return res.json({ success: true, data: rows.map(mapQuote) });
  }));

  router.patch('/quotations/:id/decision', requirePlatformUser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(['accepted', 'declined', 'revision_requested', 'cancelled']),
      reason: z.string().trim().max(500).optional().default(''),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Quotation decision is invalid.' });
    }
    if (parsed.data.status === 'revision_requested' && parsed.data.reason.length < 5) {
      return res.status(400).json({ error: 'Describe the requested revision in at least five characters.' });
    }
    await database.inTransaction(async (tx) => {
      const quote = rowsOf(await tx.query(
        `SELECT q.id, q.status, q.event_id, q.vendor_id, q.customer_id,
                vp.user_id AS vendor_user_id, e.organizer_id
         FROM quotations q JOIN vendor_profiles vp ON vp.id = q.vendor_id
         LEFT JOIN events e ON e.id = q.event_id
         WHERE q.id = $1 AND q.customer_id = $2 FOR UPDATE OF q`,
        [id.data, req.platformUser.id],
      ))[0];
      if (!quote || (quote.event_id && Number(quote.organizer_id) !== Number(req.platformUser.id))) {
        throw httpError('Quotation not found.', 404);
      }
      if (parsed.data.status === 'cancelled'
        ? quote.status !== 'draft'
        : !['sent', 'revision_requested'].includes(quote.status)) {
        throw httpError('This quotation is no longer awaiting a decision.', 409);
      }
      await tx.query(
        `UPDATE quotations SET status = $1, updated_at = NOW(),
           notes = CASE
             WHEN NULLIF(notes, '') IS NULL THEN NULLIF($2, '')
             WHEN NULLIF($2, '') IS NULL THEN notes
             ELSE notes || E'\\n\\n' || $2
           END WHERE id = $3`,
        [parsed.data.status, parsed.data.reason ? `Customer: ${parsed.data.reason}` : '', id.data],
      );
      await notify(tx, {
        userId: quote.vendor_user_id, title: 'Quotation update',
        message: `The customer ${parsed.data.status.replaceAll('_', ' ')} quotation #${id.data}.${parsed.data.reason ? ` ${parsed.data.reason}` : ''}`,
        type: 'booking', relatedType: 'quotation', relatedId: id.data, actorId: req.platformUser.id,
        idempotencyKey: `quotation-decision:${id.data}:${parsed.data.status}:${quote.vendor_user_id}`,
      });
      await audit(tx, req, {
        actorId: req.platformUser.id, action: `customer.quotation_${parsed.data.status}`,
        entityType: 'quotation', entityId: id.data, details: { eventId: quote.event_id === null ? null : Number(quote.event_id) },
      });
    });
    return res.json({ data: { id: id.data, status: parsed.data.status } });
  }));

  router.get('/complaints', requirePlatformRole('customer'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `SELECT c.id, c.booking_id, c.subject, c.details, c.status, c.resolution, c.created_at,
              COALESCE((
                SELECT h.details ->> 'category' FROM complaint_history h
                WHERE h.complaint_id = c.id AND h.action = 'created'
                ORDER BY h.id LIMIT 1
              ), 'general_inquiry') AS category,
              COALESCE((
                SELECT json_agg(json_build_object(
                  'id', h.id, 'actorId', h.actor_id, 'action', h.action,
                  'details', h.details, 'createdAt', h.created_at
                ) ORDER BY h.id)
                FROM complaint_history h WHERE h.complaint_id = c.id
              ), '[]'::json) AS history,
              vp.business_name AS vendor_name
       FROM complaints c LEFT JOIN bookings b ON b.id = c.booking_id
       LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE c.user_id = $1 ORDER BY c.created_at DESC LIMIT 100`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map((row) => ({
      ...row,
      id: Number(row.id),
      booking_id: row.booking_id === null ? null : Number(row.booking_id),
      reference: `CMP-${String(row.id).padStart(6, '0')}`,
    })) });
  }));

  router.post('/complaints', requirePlatformRole('customer'), asyncHandler(async (req, res) => {
    const parsed = z.object({
      bookingId: z.union([z.coerce.number().int().positive(), z.null()]).optional(),
      category: z.enum([
        'general_inquiry', 'event_booking_support', 'vendor_support',
        'payment_billing', 'technical_support', 'account_assistance',
      ]).default('general_inquiry'),
      subject: z.string().trim().min(3).max(180),
      details: z.string().trim().min(10).max(10000),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Complaint details are invalid.' });
    }

    try {
      const complaintId = await database.inTransaction(async (tx) => {
        if (parsed.data.bookingId) {
          const booking = await tx.query(
            `SELECT b.id FROM bookings b JOIN events e ON e.id = b.event_id
             WHERE b.id = $1 AND e.organizer_id = $2`,
            [parsed.data.bookingId, req.platformUser.id],
          );
          if (!booking.rows[0]) throw httpError('Booking not found.', 404);
        }

        const inserted = await tx.query(
          `INSERT INTO complaints (user_id, booking_id, subject, details, status)
           VALUES ($1, $2, $3, $4, 'open') RETURNING id`,
          [req.platformUser.id, parsed.data.bookingId || null, parsed.data.subject, parsed.data.details],
        );
        const id = Number(inserted.rows[0].id);
        await tx.query(
          `INSERT INTO complaint_history (complaint_id, actor_id, action, to_status, details)
           VALUES ($1, $2, 'created', 'open', $3::jsonb)`,
          [id, req.platformUser.id, JSON.stringify({
            category: parsed.data.category,
            bookingId: parsed.data.bookingId || null,
          })],
        );
        await audit(tx, req, {
          actorId: req.platformUser.id,
          action: 'complaint.created',
          entityType: 'complaint',
          entityId: id,
          details: { bookingId: parsed.data.bookingId || null },
        });

        await notifyAdminEvent(tx, 'complaint.created', {
          entityId: id,
          actorId: req.platformUser.id,
        });
        return id;
      });
      return res.status(201).json({
        success: true,
        data: { id: complaintId, reference: `CMP-${String(complaintId).padStart(6, '0')}`, status: 'open' },
      });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }));

  router.post('/complaints/:id/replies', requirePlatformUser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const parsed = z.object({
      message: z.string().trim().min(5).max(4000),
    }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'A valid support reply is required.' });
    }

    try {
      const reply = await database.inTransaction(async (tx) => {
        const complaint = await tx.query(
          'SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2 FOR UPDATE',
          [id.data, req.platformUser.id],
        );
        const record = complaint.rows[0];
        if (!record) throw httpError('Complaint not found.', 404);
        if (!['open', 'under_review', 'investigating'].includes(record.status)) {
          throw httpError('Replies are not allowed for a closed support ticket.', 409);
        }

        const inserted = await tx.query(
          `INSERT INTO complaint_history (complaint_id, actor_id, action, from_status, to_status, details)
           VALUES ($1, $2, 'customer_reply', $3, $3, $4::jsonb)
           RETURNING id, created_at`,
          [id.data, req.platformUser.id, record.status, JSON.stringify({ message: parsed.data.message })],
        );
        const replyId = Number(inserted.rows[0].id);
        await notifyAdminEvent(tx, 'complaint.reply_added', {
          entityId: replyId,
          actorId: req.platformUser.id,
        });
        await audit(tx, req, {
          actorId: req.platformUser.id,
          action: 'complaint.customer_reply',
          entityType: 'complaint',
          entityId: id.data,
          details: { replyId },
        });
        return { id: replyId, createdAt: inserted.rows[0].created_at };
      });
      return res.status(201).json({ success: true, data: { ...reply, ticketId: id.data } });
    } catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message });
      throw error;
    }
  }));

  router.get('/complaints/:id', requirePlatformUser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Complaint ID is invalid.' });
    const complaint = await database.query(
      `SELECT id, booking_id, subject, details, status, resolution, created_at
       FROM complaints WHERE id = $1 AND user_id = $2`,
      [id.data, req.platformUser.id],
    );
    const row = complaint.rows[0];
    if (!row) return res.status(404).json({ error: 'Complaint not found.' });
    const [attachments, history] = await Promise.all([
      database.query(
        `SELECT id, original_name, content_type, file_size, created_at
         FROM complaint_attachments WHERE complaint_id = $1 ORDER BY id DESC`,
        [id.data],
      ),
      database.query(
        `SELECT id, actor_id, action, from_status, to_status, reason, details, created_at
         FROM complaint_history WHERE complaint_id = $1 ORDER BY id DESC`,
        [id.data],
      ),
    ]);
    return res.json({ success: true, data: {
      ...row,
      id: Number(row.id),
      booking_id: row.booking_id === null ? null : Number(row.booking_id),
      reference: `CMP-${String(id.data).padStart(6, '0')}`,
      attachments: attachments.rows.map((attachment) => ({ ...attachment, id: Number(attachment.id) })),
      history: history.rows,
    } });
  }));

  router.post('/complaints/:id/attachments', requirePlatformUser, complaintAttachmentParser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Complaint ID is invalid.' });
    if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'Upload a PDF, JPEG, PNG, or WebP attachment.' });
    const contentType = req.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    const validation = validateComplaintAttachment(req.body, contentType);
    if (!validation.valid) return res.status(400).json({ error: validation.error });

    const created = await database.inTransaction(async (tx) => {
      const complaint = await tx.query(
        'SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id.data, req.platformUser.id],
      );
      if (!complaint.rows[0]) throw httpError('Complaint not found.', 404);
      const inserted = await tx.query(
        `INSERT INTO complaint_attachments
         (complaint_id, uploaded_by, original_name, content_type, file_size, sha256, file_data)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [id.data, req.platformUser.id, sanitizeComplaintAttachmentName(req.query.filename),
          contentType, validation.fileSize, validation.sha256, req.body],
      );
      const attachmentId = Number(inserted.rows[0].id);
      await tx.query(
        `INSERT INTO complaint_history (complaint_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, 'attachment_added', $3, $3, $4::jsonb)`,
        [id.data, req.platformUser.id, complaint.rows[0].status,
          JSON.stringify({ attachmentId, contentType, fileSize: validation.fileSize })],
      );
      await audit(tx, req, {
        actorId: req.platformUser.id,
        action: 'complaint.attachment_added',
        entityType: 'complaint',
        entityId: id.data,
        details: { attachmentId, contentType, fileSize: validation.fileSize },
      });
      return attachmentId;
    });
    return res.status(201).json({ success: true, data: { id: created } });
  }));

  router.get('/complaints/:id/attachments/:attachmentId', requirePlatformUser, asyncHandler(async (req, res) => {
    const id = z.coerce.number().int().positive().safeParse(req.params.id);
    const attachmentId = z.coerce.number().int().positive().safeParse(req.params.attachmentId);
    if (!id.success || !attachmentId.success) return res.status(400).json({ error: 'Attachment ID is invalid.' });
    const result = await database.query(
      `SELECT a.original_name, a.content_type, a.file_size, a.file_data
       FROM complaint_attachments a JOIN complaints c ON c.id = a.complaint_id
       WHERE a.id = $1 AND c.id = $2 AND c.user_id = $3`,
      [attachmentId.data, id.data, req.platformUser.id],
    );
    const file = result.rows[0];
    if (!file) return res.status(404).json({ error: 'Attachment not found.' });
    res.set({
      'Content-Type': file.content_type,
      'Content-Length': file.file_size,
      'Content-Disposition': `attachment; filename="${sanitizeComplaintAttachmentName(file.original_name)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(file.file_data);
  }));

  return router;
}

function createPostgresVendorRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  async function ownVendor(req) {
    return rowsOf(await database.query(
      'SELECT id, verification_status, operating_hours FROM vendor_profiles WHERE user_id = $1',
      [req.platformUser.id],
    ))[0] || null;
  }

  router.get('/availability', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    const [availability, bookings] = await Promise.all([
      database.query('SELECT available_date, status, note FROM vendor_availability WHERE vendor_id = $1 ORDER BY available_date', [vendor.id]),
      database.query(
        `SELECT b.id, COALESCE(b.scheduled_date::date, e.start_date::date) AS available_date,
                e.title AS event_title, b.service_description
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE b.vendor_id = $1 AND b.status = ANY($2::varchar[])
         ORDER BY available_date`,
        [vendor.id, reservedBookingStatuses],
      ),
    ]);
    const schedule = new Map(availability.rows.map((row) => [String(row.available_date).slice(0, 10), {
      date: String(row.available_date).slice(0, 10), status: row.status, note: row.note || '',
    }]));
    for (const booking of bookings.rows) {
      const date = String(booking.available_date).slice(0, 10);
      schedule.set(date, {
        ...(schedule.get(date) || {}), date, status: 'booked', note: booking.event_title,
        bookingId: Number(booking.id), service: booking.service_description,
      });
    }
    return res.json({ success: true, data: {
      schedule: [...schedule.values()].sort((a, b) => a.date.localeCompare(b.date)),
      businessHours: vendor.operating_hours || {},
    } });
  }));

  const availabilitySchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    status: z.enum(['available', 'blocked']),
    note: z.string().trim().max(255).optional().default(''),
  }).strict();
  async function availabilityConflict(tx, vendorId, date) {
    await lockBookingVendor(tx, vendorId);
    return rowsOf(await tx.query(
      `SELECT b.id FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE b.vendor_id = $1 AND b.status = ANY($2::varchar[])
         AND COALESCE(b.scheduled_date::date, e.start_date::date) = $3::date LIMIT 1`,
      [vendorId, reservedBookingStatuses, date],
    )).length > 0;
  }

  router.post('/availability', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const parsed = availabilitySchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request data.', details: parsed.error.issues.map(({ path, message }) => ({ field: path.join('.'), message })) });
    if (!validDateOnly(parsed.data.date)
      || parsed.data.date < new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ error: 'Past availability dates cannot be changed.' });
    }
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    if (vendor.verification_status !== 'verified') {
      return res.status(403).json({ error: `Vendor access is unavailable while the account is ${vendor.verification_status.replaceAll('_', ' ')}.` });
    }
    await database.inTransaction(async (tx) => {
      if (await availabilityConflict(tx, vendor.id, parsed.data.date)) {
        throw httpError('A confirmed booking already reserves this date.', 409);
      }
      await tx.query(
        `INSERT INTO vendor_availability (vendor_id, available_date, status, note)
         VALUES ($1, $2::date, $3, $4)
         ON CONFLICT (vendor_id, available_date)
         DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note`,
        [vendor.id, parsed.data.date, parsed.data.status, parsed.data.note || null],
      );
    });
    return res.status(201).json({ data: { date: parsed.data.date, status: parsed.data.status, note: parsed.data.note } });
  }));

  router.patch('/availability/:date', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const parsed = availabilitySchema.safeParse({ ...req.body, date: req.params.date });
    if (!parsed.success) return res.status(400).json({ error: 'Invalid request data.' });
    if (!validDateOnly(parsed.data.date)
      || parsed.data.date < new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ error: 'Past availability dates cannot be changed.' });
    }
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    if (vendor.verification_status !== 'verified') {
      return res.status(403).json({ error: `Vendor access is unavailable while the account is ${vendor.verification_status.replaceAll('_', ' ')}.` });
    }
    const updated = await database.inTransaction(async (tx) => {
      if (await availabilityConflict(tx, vendor.id, parsed.data.date)) {
        throw httpError('A confirmed booking already reserves this date.', 409);
      }
      return rowsOf(await tx.query(
        `UPDATE vendor_availability SET status = $1, note = $2
         WHERE vendor_id = $3 AND available_date = $4::date RETURNING available_date`,
        [parsed.data.status, parsed.data.note || null, vendor.id, parsed.data.date],
      )).length > 0;
    });
    if (!updated) return res.status(404).json({ error: 'Availability record not found.' });
    return res.json({ data: { date: parsed.data.date, status: parsed.data.status, note: parsed.data.note } });
  }));

  router.delete('/availability/:date', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.params.date);
    if (!date.success || !validDateOnly(date.data)) return res.status(400).json({ error: 'A valid availability date is required.' });
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    if (vendor.verification_status !== 'verified') {
      return res.status(403).json({ error: `Vendor access is unavailable while the account is ${vendor.verification_status.replaceAll('_', ' ')}.` });
    }
    const deleted = await database.inTransaction(async (tx) => {
      if (await availabilityConflict(tx, vendor.id, date.data)) {
        throw httpError('A confirmed booking already reserves this date.', 409);
      }
      return rowsOf(await tx.query(
        'DELETE FROM vendor_availability WHERE vendor_id = $1 AND available_date = $2::date RETURNING id',
        [vendor.id, date.data],
      )).length > 0;
    });
    if (!deleted) return res.status(404).json({ error: 'Availability record not found.' });
    return res.status(204).end();
  }));

  router.get('/quotations', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    const rows = rowsOf(await database.query(
      `SELECT q.*, u.full_name AS customer_name, e.title AS event_title
       FROM quotations q LEFT JOIN users u ON u.id = q.customer_id
       LEFT JOIN events e ON e.id = q.event_id
       WHERE q.vendor_id = $1 ORDER BY q.created_at DESC`,
      [vendor.id],
    ));
    return res.json({ success: true, data: rows.map((row) => ({
      ...mapQuote(row),
      status: row.status === 'accepted' ? 'Awaiting payment' : vendorStatusLabel(row.status),
      customer: row.customer_name || 'Customer pending',
    })) });
  }));

  router.get('/bookings', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    const rows = rowsOf(await database.query(
      `SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.status, b.created_at,
              e.title AS event_title, e.city, e.venue, e.guest_count, e.notes AS event_notes,
              TO_CHAR(e.start_date, 'YYYY-MM-DD') AS event_start_date,
              u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
              (SELECT p.status FROM payments p WHERE p.booking_id = b.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status
       FROM bookings b JOIN events e ON e.id = b.event_id JOIN users u ON u.id = e.organizer_id
       WHERE b.vendor_id = $1 AND b.status IN ('accepted', 'confirmed')
       ORDER BY e.start_date DESC`,
      [vendor.id],
    ));
    return res.json({ success: true, data: rows.map((row) => ({
      id: Number(row.id), customer: row.customer_name, customerEmail: row.customer_email,
      customerPhone: row.customer_phone, event: row.event_title,
      service: row.service_description,
      eventLocation: [row.venue, row.city].filter(Boolean).join(', '),
      date: row.event_start_date, status: row.status, amount: Number(row.quoted_amount || 0),
      status: vendorStatusLabel(row.status),
      currency: String(row.currency || 'ETB').trim(), paymentStatus: row.payment_status || 'unpaid',
    })) });
  }));

  router.get('/booking-requests', requirePlatformUser, asyncHandler(async (req, res) => {
    if (req.platformUser.role !== 'provider' || !req.platformUser.is_vendor) return res.status(403).json({ error: 'Provider vendor access is required.' });
    const vendor = await ownVendor(req);
    if (!vendor) return res.status(404).json({ error: 'Vendor profile not found.' });
    const rows = rowsOf(await database.query(
      `SELECT b.id, b.service_description, b.quoted_amount, b.currency, b.status, b.created_at,
              e.title AS event_title, e.city, e.notes AS event_notes, e.guest_count, e.venue,
              TO_CHAR(e.start_date, 'YYYY-MM-DD') AS event_start_date,
              u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
              (SELECT p.status FROM payments p WHERE p.booking_id = b.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status
       FROM bookings b JOIN events e ON e.id = b.event_id JOIN users u ON u.id = e.organizer_id
       WHERE b.vendor_id = $1 AND b.status IN ('requested', 'under_review', 'quoted')
       ORDER BY b.created_at DESC`,
      [vendor.id],
    ));
    return res.json({ success: true, data: rows.map((row) => ({
      id: Number(row.id), customer: row.customer_name, customerEmail: row.customer_email,
      customerPhone: row.customer_phone, event: row.event_title, date: row.event_start_date,
      eventLocation: [row.venue, row.city].filter(Boolean).join(', '), guestCount: row.guest_count === null ? null : Number(row.guest_count),
      requirements: row.event_notes || '', service: row.service_description,
      status: ({ requested: 'Pending', under_review: 'Under Review', quoted: 'Quoted' })[row.status] || row.status,
      amount: Number(row.quoted_amount || 0), currency: String(row.currency || 'ETB').trim(),
      paymentStatus: row.payment_status || 'unpaid',
    })) });
  }));
  return router;
}

export function createPostgresBookingRouters({ database, storage = null }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  return {
    platform: createPostgresPlatformRouter({ database: normalizedDatabase, storage }),
    customer: createPostgresCustomerRouter({ database: normalizedDatabase }),
    vendor: createPostgresVendorRouter({ database: normalizedDatabase }),
  };
}
