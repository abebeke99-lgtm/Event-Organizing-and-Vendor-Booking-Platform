import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';
import { requirePlatformUser } from '../middleware/requirePlatformUser.js';

const reviewSchema = z.object({
  bookingId: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).default(''),
  photos: z.array(z.string().trim().url().max(2048)
    .refine((value) => /^https:\/\//i.test(value), 'Photo URLs must use HTTPS.'))
    .max(5).default([]),
}).strict();

const reviewUpdateSchema = reviewSchema.omit({ bookingId: true }).partial().strict()
  .refine((value) => Object.keys(value).length > 0, 'Enter at least one review field to update.');

const positiveIdSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const conversationQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
}).strict();

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function mapReview(row) {
  return {
    id: Number(row.id),
    bookingId: Number(row.booking_id),
    vendorId: Number(row.vendor_id),
    vendorName: row.vendor_name,
    serviceTitle: row.service_title,
    eventTitle: row.event_title,
    rating: Number(row.rating),
    comment: row.comment || '',
    photos: Array.isArray(row.photos) ? row.photos : [],
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapFavorite(row) {
  return {
    ...row,
    id: Number(row.id),
    itemId: Number(row.id),
    itemKey: `${row.item_type}:${row.id}`,
    providerName: row.provider_name,
    providerId: row.provider_id === null ? null : Number(row.provider_id),
    serviceId: row.service_id === null ? null : Number(row.service_id),
    providerVerified: Boolean(row.provider_verified),
    rating: Number(row.rating || 0),
    reviewCount: Number(row.review_count || 0),
    price: row.price === null ? null : Number(row.price),
    imageUrl: row.image_url || null,
    eventDate: row.event_date || null,
    createdAt: row.saved_at,
  };
}

export function createPostgresCustomerEngagementRouter({ database }) {
  const router = Router();

  router.get('/favorites', requirePlatformUser, requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    const result = await database.query(
      `WITH saved AS (
         SELECT item_type, item_id, MAX(created_at) AS saved_at
         FROM (
           SELECT item_type, item_id, created_at
           FROM customer_discover_favorites WHERE user_id = $1
           UNION ALL
           SELECT 'provider', vendor_id, created_at
           FROM favorites WHERE user_id = $1
           UNION ALL
           SELECT 'service', service_id, created_at
           FROM customer_service_favorites WHERE user_id = $1
         ) saved_items
         GROUP BY item_type, item_id
       ), public_items AS (
         SELECT 'event'::text AS item_type, e.id, e.title, COALESCE(e.event_type, 'Event') AS category,
                e.city AS location, e.start_date AS event_date, e.budget AS price, 'ETB'::text AS currency,
                e.organizer_id AS provider_id, COALESCE(u.full_name, 'Event organizer') AS provider_name,
                FALSE AS provider_verified, e.cover_image_url AS image_url,
                NULL::bigint AS service_id, 0::numeric AS rating, 0::integer AS review_count,
                e.created_at
         FROM events e JOIN users u ON u.id = e.organizer_id AND u.status = 'active'
         WHERE (e.status IN ('active', 'published', 'upcoming', 'open', 'booked', 'in_progress')
             OR (e.status = 'completed' AND e.published_at IS NOT NULL))
         UNION ALL
         SELECT 'service', s.id, s.title, COALESCE(sc.service_menu_name, sc.name, 'General'),
                vp.city, NULL::timestamptz, s.price, COALESCE(NULLIF(BTRIM(s.currency), ''), 'ETB'),
                vp.id, vp.business_name, TRUE,
                (SELECT '/api/platform/services/' || vm.service_id::text || '/media/' || vm.id::text
                 FROM vendor_media vm WHERE vm.service_id = s.id AND vm.media_type = 'service'
                 ORDER BY vm.created_at DESC, vm.id DESC LIMIT 1),
                s.id,
                COALESCE((SELECT ROUND(AVG(r.rating), 1)::numeric FROM reviews r
                  JOIN bookings b ON b.id = r.booking_id
                  WHERE b.service_id = s.id AND r.status = 'published'), 0),
                (SELECT COUNT(*)::integer FROM reviews r JOIN bookings b ON b.id = r.booking_id
                 WHERE b.service_id = s.id AND r.status = 'published'),
                s.created_at
         FROM services s
         JOIN vendor_profiles vp ON vp.id = s.vendor_id
           AND vp.verification_status = 'verified' AND vp.approval_status = 'approved'
         JOIN users u ON u.id = vp.user_id AND u.status = 'active'
         LEFT JOIN service_categories sc ON sc.id = s.category_id AND sc.is_active = TRUE
         WHERE s.status = 'active' AND s.approval_status = 'approved'
         UNION ALL
         SELECT 'provider', vp.id, vp.business_name, COALESCE(sc.service_menu_name, sc.name, 'General'),
                vp.city, NULL::timestamptz,
                (SELECT MIN(s.price) FROM services s
                 WHERE s.vendor_id = vp.id AND s.status = 'active' AND s.approval_status = 'approved'),
                'ETB', vp.id, vp.business_name, TRUE,
                (SELECT '/api/platform/vendors/' || vm.vendor_id::text || '/media/' || vm.id::text
                 FROM vendor_media vm WHERE vm.vendor_id = vp.id AND vm.service_id IS NULL
                   AND vm.media_type IN ('cover', 'logo', 'portfolio')
                 ORDER BY vm.created_at DESC, vm.id DESC LIMIT 1),
                (SELECT s.id FROM services s
                 WHERE s.vendor_id = vp.id AND s.status = 'active' AND s.approval_status = 'approved'
                 ORDER BY s.price NULLS LAST, s.id LIMIT 1),
                COALESCE((SELECT ROUND(AVG(r.rating), 1)::numeric FROM reviews r
                  JOIN bookings b ON b.id = r.booking_id
                  WHERE b.vendor_id = vp.id AND r.status = 'published'), 0),
                (SELECT COUNT(*)::integer FROM reviews r JOIN bookings b ON b.id = r.booking_id
                 WHERE b.vendor_id = vp.id AND r.status = 'published'),
                vp.created_at
         FROM vendor_profiles vp
         JOIN users u ON u.id = vp.user_id AND u.status = 'active'
         LEFT JOIN service_categories sc ON sc.id = vp.category_id AND sc.is_active = TRUE
         WHERE vp.verification_status = 'verified' AND vp.approval_status = 'approved'
       )
       SELECT p.item_type, p.id, p.title, p.category, p.location, p.event_date, p.price, p.currency,
              p.provider_id, p.provider_name, p.provider_verified, p.image_url, p.service_id,
              p.rating, p.review_count, saved.saved_at
       FROM saved JOIN public_items p
         ON p.item_type = saved.item_type AND p.id = saved.item_id
       ORDER BY saved.saved_at DESC, p.title`,
      [req.platformUser.id],
    );
    return res.json({ success: true, data: result.rows.map(mapFavorite) });
  }));

  router.get('/reviews', requirePlatformUser, requirePermission('reviews.view'), asyncHandler(async (req, res) => {
    const [reviews, eligibleBookings] = await Promise.all([
      database.query(
        `SELECT r.id, r.booking_id, r.rating, r.comment, r.photos, r.status, r.created_at,
                b.vendor_id, vp.business_name AS vendor_name, s.title AS service_title, e.title AS event_title
         FROM reviews r
         JOIN bookings b ON b.id = r.booking_id
         JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         LEFT JOIN services s ON s.id = b.service_id
         WHERE e.organizer_id = $1 AND r.status <> 'hidden'
         ORDER BY r.created_at DESC, r.id DESC`,
        [req.platformUser.id],
      ),
      database.query(
        `SELECT b.id, b.vendor_id, vp.business_name AS vendor_name, s.title AS service_title,
                b.service_description, e.title AS event_title, COALESCE(b.scheduled_date, e.start_date) AS completed_at
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         LEFT JOIN services s ON s.id = b.service_id
         WHERE e.organizer_id = $1 AND b.status = 'completed'
           AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.booking_id = b.id)
         ORDER BY COALESCE(b.scheduled_date, e.start_date) DESC, b.id DESC`,
        [req.platformUser.id],
      ),
    ]);
    return res.json({
      success: true,
      data: reviews.rows.map(mapReview),
      eligibleBookings: eligibleBookings.rows.map((row) => ({
        id: Number(row.id),
        vendorId: Number(row.vendor_id),
        vendorName: row.vendor_name,
        serviceTitle: row.service_title || row.service_description,
        eventTitle: row.event_title,
        completedAt: row.completed_at,
      })),
    });
  }));

  router.post('/reviews', requirePlatformUser, requirePermission('reviews.create'), asyncHandler(async (req, res) => {
    const parsed = reviewSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Review details are invalid.' });
    const review = await database.inTransaction(async (tx) => {
      const booking = await tx.query(
        `SELECT b.id, b.status, e.organizer_id
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE b.id = $1 FOR UPDATE`,
        [parsed.data.bookingId],
      );
      const record = booking.rows[0];
      if (!record || Number(record.organizer_id) !== Number(req.platformUser.id)) {
        throw httpError('Completed booking not found.', 404);
      }
      if (record.status !== 'completed') throw httpError('Reviews can only be submitted for completed bookings.', 409);
      const existing = await tx.query('SELECT id FROM reviews WHERE booking_id = $1 LIMIT 1', [record.id]);
      if (existing.rows[0]) throw httpError('A review has already been submitted for this booking.', 409);
      const created = await tx.query(
        `INSERT INTO reviews (booking_id, rating, comment, photos, status)
         VALUES ($1, $2, $3, $4::jsonb, 'published')
         RETURNING id, booking_id, rating, comment, photos, status, created_at`,
        [record.id, parsed.data.rating, parsed.data.comment || null, JSON.stringify(parsed.data.photos)],
      );
      const row = created.rows[0];
      await tx.query(
        `INSERT INTO review_history (review_id, actor_id, action, to_status)
         VALUES ($1, $2, 'created', 'published')`,
        [row.id, req.platformUser.id],
      );
      return row;
    });
    return res.status(201).json({ success: true, data: review });
  }));

  router.put('/reviews/:id', requirePlatformUser, requirePermission('reviews.edit'), asyncHandler(async (req, res) => {
    const id = positiveIdSchema.safeParse(req.params.id);
    const parsed = reviewUpdateSchema.safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Review details are invalid.' });
    const updated = await database.inTransaction(async (tx) => {
      const current = await tx.query(
        `SELECT r.id, r.status, r.rating, r.comment, r.photos
         FROM reviews r JOIN bookings b ON b.id = r.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE r.id = $1 AND e.organizer_id = $2 FOR UPDATE OF r`,
        [id.data, req.platformUser.id],
      );
      if (!current.rows[0]) throw httpError('Review not found.', 404);
      if (current.rows[0].status !== 'published') throw httpError('This review can no longer be edited.', 409);
      const values = [
        parsed.data.rating ?? current.rows[0].rating,
        parsed.data.comment ?? current.rows[0].comment ?? '',
        JSON.stringify(parsed.data.photos ?? current.rows[0].photos ?? []),
        id.data,
        req.platformUser.id,
      ];
      const changed = await tx.query(
        `UPDATE reviews r SET rating = $1, comment = NULLIF($2, ''), photos = $3::jsonb
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE r.id = $4 AND r.booking_id = b.id AND e.organizer_id = $5
         RETURNING r.id, r.booking_id, r.rating, r.comment, r.photos, r.status, r.created_at`,
        values,
      );
      await tx.query(
        `INSERT INTO review_history (review_id, actor_id, action, from_status, to_status)
         VALUES ($1, $2, 'edited', 'published', 'published')`,
        [id.data, req.platformUser.id],
      );
      return changed.rows[0];
    });
    return res.json({ success: true, data: updated });
  }));

  router.delete('/reviews/:id', requirePlatformUser, requirePermission('reviews.delete'), asyncHandler(async (req, res) => {
    const id = positiveIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Review ID is invalid.' });
    await database.inTransaction(async (tx) => {
      const current = await tx.query(
        `SELECT r.id, r.status FROM reviews r
         JOIN bookings b ON b.id = r.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE r.id = $1 AND e.organizer_id = $2 FOR UPDATE OF r`,
        [id.data, req.platformUser.id],
      );
      if (!current.rows[0] || current.rows[0].status === 'hidden') throw httpError('Review not found.', 404);
      await tx.query(
        `UPDATE reviews SET status = 'hidden' WHERE id = $1`,
        [id.data],
      );
      await tx.query(
        `INSERT INTO review_history (review_id, actor_id, action, from_status, to_status)
         VALUES ($1, $2, 'customer_deleted', $3, 'hidden')`,
        [id.data, req.platformUser.id, current.rows[0].status],
      );
    });
    return res.json({ success: true, data: { id: id.data, deleted: true } });
  }));

  router.get('/conversations', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const parsed = conversationQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Conversation search is invalid.' });
    const result = await database.query(
      `SELECT b.id, b.event_id, e.title AS event_title, b.status AS booking_status,
              vp.business_name AS vendor_name, COALESCE(s.title, b.service_description) AS service_title,
              latest.body AS last_message, latest.created_at AS last_message_at,
              latest.sender_id AS last_sender_id, COALESCE(unread.total, 0)::integer AS unread_count
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       LEFT JOIN services s ON s.id = b.service_id
       LEFT JOIN LATERAL (
         SELECT m.body, m.created_at, m.sender_id
         FROM messages m
         WHERE m.booking_id = b.id AND (m.sender_id = $1 OR m.recipient_id = $1)
         ORDER BY m.created_at DESC, m.id DESC LIMIT 1
       ) latest ON TRUE
       LEFT JOIN LATERAL (
         SELECT COUNT(*) AS total FROM messages m
         WHERE m.booking_id = b.id AND m.recipient_id = $1 AND m.read_at IS NULL
       ) unread ON TRUE
       WHERE e.organizer_id = $1 AND b.status NOT IN ('cancelled', 'rejected')
         AND ($2 = '' OR vp.business_name ILIKE '%' || $2 || '%'
           OR e.title ILIKE '%' || $2 || '%' OR COALESCE(latest.body, '') ILIKE '%' || $2 || '%')
       ORDER BY latest.created_at DESC NULLS LAST, b.id DESC`,
      [req.platformUser.id, parsed.data.q],
    );
    const data = result.rows.map((row) => ({
      id: Number(row.id),
      bookingId: Number(row.id),
      eventId: Number(row.event_id),
      eventTitle: row.event_title,
      bookingStatus: row.booking_status,
      vendorName: row.vendor_name,
      serviceTitle: row.service_title,
      lastMessage: row.last_message || '',
      lastMessageAt: row.last_message_at,
      lastSenderId: row.last_sender_id === null ? null : Number(row.last_sender_id),
      unreadCount: Number(row.unread_count || 0),
    }));
    return res.json({
      success: true,
      unreadCount: data.reduce((total, conversation) => total + conversation.unreadCount, 0),
      data,
    });
  }));

  router.get('/conversations/:id/messages', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const id = positiveIdSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Conversation ID is invalid.' });
    const booking = await database.query(
      `SELECT b.id FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE b.id = $1 AND e.organizer_id = $2`,
      [id.data, req.platformUser.id],
    );
    if (!booking.rows[0]) return res.status(404).json({ error: 'Conversation not found.' });
    const result = await database.inTransaction(async (tx) => {
      await tx.query(
        `UPDATE messages SET read_at = COALESCE(read_at, NOW())
         WHERE booking_id = $1 AND recipient_id = $2 AND read_at IS NULL`,
        [id.data, req.platformUser.id],
      );
      return tx.query(
        `SELECT m.id, m.sender_id, m.recipient_id, m.body, m.read_at, m.created_at, u.full_name AS sender_name
         FROM messages m JOIN users u ON u.id = m.sender_id
         WHERE m.booking_id = $1 AND (m.sender_id = $2 OR m.recipient_id = $2)
         ORDER BY m.created_at, m.id`,
        [id.data, req.platformUser.id],
      );
    });
    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        id: Number(row.id),
        senderId: Number(row.sender_id),
        recipientId: Number(row.recipient_id),
        senderName: row.sender_name,
        body: row.body,
        createdAt: row.created_at,
        read: Boolean(row.read_at),
      })),
    });
  }));

  router.post('/conversations/:id/messages', requirePlatformUser, requirePermission('messages.view_own'), asyncHandler(async (req, res) => {
    const id = positiveIdSchema.safeParse(req.params.id);
    const parsed = z.object({ body: z.string().trim().min(1).max(4000) }).strict().safeParse(req.body || {});
    if (!id.success || !parsed.success) return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Message details are invalid.' });
    const row = await database.inTransaction(async (tx) => {
      const booking = await tx.query(
        `SELECT b.id, b.status, e.title AS event_title, vp.user_id AS vendor_user_id
         FROM bookings b JOIN events e ON e.id = b.event_id
         JOIN vendor_profiles vp ON vp.id = b.vendor_id
         WHERE b.id = $1 AND e.organizer_id = $2 FOR UPDATE OF b`,
        [id.data, req.platformUser.id],
      );
      if (!booking.rows[0] || ['cancelled', 'rejected'].includes(booking.rows[0].status)) {
        throw httpError('Conversation not found.', 404);
      }
      const record = booking.rows[0];
      const created = await tx.query(
        `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, sender_id, recipient_id, body, created_at`,
        [req.platformUser.id, record.vendor_user_id, id.data, `Question about ${record.event_title}`.slice(0, 180), parsed.data.body],
      );
      const message = created.rows[0];
      await tx.query(
        `INSERT INTO notifications
           (user_id, title, message, notification_type, related_entity_type, related_entity_id,
            idempotency_key, delivery_channel, delivery_status)
         VALUES ($1, 'New customer message', $2, 'message', 'booking', $3, $4, 'in_app', 'delivered')
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [record.vendor_user_id, `New message about ${record.event_title}.`, String(id.data), `customer-message:${message.id}`],
      );
      return message;
    });
    return res.status(201).json({
      success: true,
      data: {
        id: Number(row.id),
        senderId: Number(row.sender_id),
        recipientId: Number(row.recipient_id),
        senderName: req.platformUser.full_name || req.platformUser.name || 'You',
        body: row.body,
        createdAt: row.created_at,
        read: true,
      },
    });
  }));

  router.post('/notifications/read', requirePlatformUser, requirePermission('notifications.view_own'), asyncHandler(async (req, res) => {
    const parsed = z.object({ id: positiveIdSchema.optional() }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'Notification details are invalid.' });
    if (parsed.data.id) {
      const found = await database.inTransaction(async (tx) => {
        const result = await tx.query(
          `UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, NOW())
           WHERE id = $1 AND user_id = $2 RETURNING id`,
          [parsed.data.id, req.platformUser.id],
        );
        if (!result.rows[0]) return false;
        await tx.query(
          `INSERT INTO notification_history (notification_id, actor_id, action)
           VALUES ($1, $2, 'read')`,
          [parsed.data.id, req.platformUser.id],
        );
        return true;
      });
      if (!found) return res.status(404).json({ error: 'Notification not found.' });
      return res.json({ success: true, data: { id: parsed.data.id, read: true } });
    }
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
    return res.json({ success: true, data: { changed: Number(result.rows[0].changed) } });
  }));

  return router;
}
