import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { notifyAdminEvent } from '../lib/adminNotificationService.js';
import {
  sanitizeComplaintAttachmentName,
  validateComplaintAttachment,
} from '../lib/complaintAttachments.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';
import { requirePlatformRole } from '../middleware/requirePlatformUser.js';

const categories = ['bookings', 'services', 'payments', 'account', 'events', 'other'];
const statuses = ['open', 'in_progress', 'resolved', 'closed'];
const attachmentLimit = 5 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: attachmentLimit, files: 4, fields: 4, fieldSize: 10_000 },
}).array('attachments', 4);

const faqEntries = Object.freeze([
  { id: 'booking-cancel', category: 'Bookings', question: 'How can I cancel my booking?', answer: 'Open My Events or Bookings and review the booking details. Cancellation options depend on the booking status and the organizer or vendor policy.' },
  { id: 'booking-reschedule', category: 'Bookings', question: 'Can I reschedule my booking?', answer: 'Send a message to the event organizer or vendor from the booking details. Your new date is confirmed only after they accept the change.' },
  { id: 'booking-status', category: 'Bookings', question: 'Where can I check my booking status?', answer: 'Open Bookings in your customer dashboard to see the latest status and any messages about your request.' },
  { id: 'payment-pending', category: 'Payments', question: 'Why is my payment still pending?', answer: 'Some payment methods take time to confirm. Check Payments for the latest status before trying again, so you do not submit a duplicate payment.' },
  { id: 'payment-refund', category: 'Payments', question: 'How do I request a refund?', answer: 'Open the relevant payment or booking and use the available refund request option. Refund eligibility depends on the applicable booking policy.' },
  { id: 'account-password', category: 'Account', question: 'How do I reset my password?', answer: 'Choose Forgot Password on the sign-in page and follow the instructions sent to your verified email address.' },
  { id: 'account-profile', category: 'Account', question: 'How do I update my contact details?', answer: 'Open My Profile in your dashboard to review and update the phone number and other editable profile information.' },
  { id: 'event-create', category: 'Events', question: 'How do I create an event?', answer: 'Open My Events and select Create Event. You can save a draft and return to it later.' },
  { id: 'event-guest-list', category: 'Events', question: 'Where can I manage my guest list?', answer: 'Open My Events, choose your event, and use Guest List to manage invitations and RSVPs.' },
]);
const providerFaqEntries = Object.freeze([
  { id: 'provider-booking-status', category: 'Bookings', question: 'Where can I review booking requests?', answer: 'Open Booking Management to review requests, respond to customers, and track each booking status.' },
  { id: 'provider-booking-payments', category: 'Bookings', question: 'When will a booking payment be available?', answer: 'Payment timing depends on the booking and payment status. Review Payments and Earnings for the latest transaction details.' },
  { id: 'provider-service-publishing', category: 'Services', question: 'Why is my service not visible?', answer: 'Check the service status and approval badge in Service Management. Services awaiting review become visible after approval.' },
  { id: 'provider-service-editing', category: 'Services', question: 'How do I update a service listing?', answer: 'Open Service Management, choose Edit, and save your changes. Some changes may need approval before appearing publicly.' },
  { id: 'provider-payouts', category: 'Payments', question: 'Where can I track payouts?', answer: 'Open Financial Management to review your earnings, payment status, and payout history.' },
  { id: 'provider-profile', category: 'Account', question: 'How do I update my business details?', answer: 'Open Business Management to update your business profile and verification information.' },
]);

function sanitizedText(minimum, maximum) {
  return z.string()
    .transform((value) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim())
    .pipe(z.string().min(minimum).max(maximum));
}

const createTicketSchema = z.object({
  category: z.enum(categories),
  bookingId: z.preprocess(
    (value) => value === undefined || value === '' || value === null ? null : value,
    z.coerce.number().int().positive().nullable(),
  ),
  subject: sanitizedText(3, 180),
  description: sanitizedText(10, 10_000),
}).strict();
const replySchema = z.object({
  message: sanitizedText(5, 4000),
}).strict();
const listQuerySchema = z.object({
  status: z.enum(statuses).optional(),
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
const idSchema = z.coerce.number().int().positive();

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function statusForClient(status) {
  return ['under_review', 'investigating'].includes(status) ? 'in_progress' : status;
}

function statusForDatabase(status) {
  return status === 'in_progress' ? ['under_review', 'investigating'] : [status];
}

function ticketReference(row) {
  const date = new Date(row.created_at);
  const year = Number.isNaN(date.getTime()) ? new Date().getFullYear() : date.getFullYear();
  return `TKT-${year}-${String(row.id).padStart(3, '0')}`;
}

function mapTicket(row) {
  return {
    id: Number(row.id),
    reference: ticketReference(row),
    bookingId: row.booking_id == null ? null : Number(row.booking_id),
    bookingTitle: row.event_title || null,
    subject: row.subject,
    description: row.details,
    category: row.category || 'other',
    priority: row.priority || 'medium',
    status: statusForClient(row.status),
    createdAt: row.created_at,
    lastUpdated: row.updated_at || row.created_at,
  };
}

function uploadAttachments(req, res, next) {
  upload(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Each attachment must be 5 MB or smaller.' });
    }
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'Attach up to four files using the attachments field.' });
    }
    return res.status(400).json({ error: 'Attachments could not be read. Use a PDF, JPEG, PNG, or WebP file.' });
  });
}

async function createCustomerNotification(transaction, {
  userId, ticketId, actorId, title, message, idempotencyKey,
}) {
  const inserted = await transaction.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, 'complaint', 'complaint', $4, $5, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, title, message, String(ticketId), idempotencyKey],
  );
  const notificationId = inserted.rows[0]?.id;
  if (notificationId) {
    await transaction.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [notificationId, actorId, JSON.stringify({ source: 'support_ticket', ticketId })],
    );
  }
}

function withRequiredTransaction(database, work) {
  if (typeof database.inTransaction !== 'function') {
    throw new TypeError('A transactional PostgreSQL database adapter is required.');
  }
  return database.inTransaction(work);
}

export function createPostgresCustomerSupportRouter({ database: databaseInput, role = 'customer' }) {
  if (!['customer', 'provider'].includes(role)) {
    throw new TypeError('Support is available only to customer and provider roles.');
  }
  const database = normalizeDatabaseAdapter(databaseInput);
  if (!database || typeof database.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();
  const createTicketLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `support:${role}:${req.platformUser.id}`,
    message: { error: 'Too many new support tickets. Please wait before submitting another.' },
  });

  router.use(requirePlatformRole(role), (req, _res, next) => {
    req.user = req.platformUser;
    next();
  });

  router.get('/faqs', requirePermission('support.tickets.view_own'), (_req, res) => (
    res.json({ success: true, data: role === 'provider' ? providerFaqEntries : faqEntries })
  ));

  router.get('/tickets', requirePermission('support.tickets.view_own'), asyncHandler(async (req, res) => {
    const parsed = listQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Ticket filters are invalid.' });
    }
    const { page, pageSize, status, q } = parsed.data;
    const userId = req.user.id;
    const values = [userId];
    const filters = ['c.user_id = $1'];
    if (status) {
      const databaseStatuses = statusForDatabase(status);
      values.push(databaseStatuses.length === 1 ? databaseStatuses[0] : databaseStatuses);
      filters.push(databaseStatuses.length === 1
        ? `c.status = $${values.length}`
        : `c.status = ANY($${values.length}::varchar[])`);
    }
    if (q) {
      values.push(`%${q}%`);
      filters.push(`(c.subject ILIKE $${values.length} OR c.details ILIKE $${values.length} OR c.id::text ILIKE $${values.length})`);
    }
    const where = filters.join(' AND ');
    const offset = (page - 1) * pageSize;
    const [count, statusCounts, tickets, bookings] = await Promise.all([
      database.query(`SELECT COUNT(*)::int AS total FROM complaints c WHERE ${where}`, values),
      database.query(
        `SELECT
           COUNT(*) FILTER (WHERE c.status = 'open')::int AS open,
           COUNT(*) FILTER (WHERE c.status IN ('under_review', 'investigating'))::int AS in_progress,
           COUNT(*) FILTER (WHERE c.status = 'resolved')::int AS resolved,
           COUNT(*) FILTER (WHERE c.status = 'closed')::int AS closed
         FROM complaints c WHERE c.user_id = $1`,
        [userId],
      ),
      database.query(
        `SELECT c.id, c.booking_id, c.subject, c.details, c.category, c.priority, c.status,
                c.created_at, c.updated_at, e.title AS event_title
         FROM complaints c
         LEFT JOIN bookings b ON b.id = c.booking_id
         LEFT JOIN events e ON e.id = b.event_id
         WHERE ${where}
         ORDER BY c.updated_at DESC, c.id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, offset],
      ),
      database.query(
        role === 'provider'
          ? `SELECT b.id, e.title AS event_title, vp.business_name AS vendor_name
             FROM bookings b
             LEFT JOIN events e ON e.id = b.event_id
             LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE e.organizer_id = $1
                OR b.vendor_id = (SELECT id FROM vendor_profiles WHERE user_id = $1)
             ORDER BY COALESCE(e.start_date, b.created_at) DESC, b.id DESC
             LIMIT 100`
          : `SELECT b.id, e.title AS event_title, vp.business_name AS vendor_name
             FROM bookings b
             JOIN events e ON e.id = b.event_id
             LEFT JOIN vendor_profiles vp ON vp.id = b.vendor_id
             WHERE e.organizer_id = $1
             ORDER BY e.start_date DESC, b.id DESC
             LIMIT 100`,
        [userId],
      ),
    ]);
    const total = Number(count.rows[0]?.total || 0);
    return res.json({
      success: true,
      data: tickets.rows.map(mapTicket),
      counts: Object.fromEntries(Object.entries(statusCounts.rows[0] || {}).map(([key, value]) => [key, Number(value || 0)])),
      bookings: bookings.rows.map((booking) => ({
        id: Number(booking.id),
        title: booking.event_title,
        vendorName: booking.vendor_name || 'Event booking',
      })),
      pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }));

  router.post('/tickets', requirePermission('support.tickets.create_own'), createTicketLimiter, uploadAttachments,
    asyncHandler(async (req, res) => {
      const parsed = createTicketSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Ticket details are invalid.' });
      }
      const attachments = (req.files || []).map((file) => {
        const validation = validateComplaintAttachment(file.buffer, file.mimetype.toLowerCase());
        if (!validation.valid) throw httpError(validation.error, 400);
        return {
          ...validation,
          name: sanitizeComplaintAttachmentName(file.originalname),
          contentType: file.mimetype.toLowerCase(),
          buffer: file.buffer,
        };
      });
      const ticket = await withRequiredTransaction(database, async (transaction) => {
        if (parsed.data.bookingId !== null) {
          const booking = await transaction.query(
            role === 'provider'
              ? `SELECT b.id FROM bookings b
                 LEFT JOIN events e ON e.id = b.event_id
                 WHERE b.id = $1
                   AND (e.organizer_id = $2
                     OR b.vendor_id = (SELECT id FROM vendor_profiles WHERE user_id = $2))`
              : `SELECT b.id FROM bookings b
                 JOIN events e ON e.id = b.event_id
                 WHERE b.id = $1 AND e.organizer_id = $2`,
            [parsed.data.bookingId, req.user.id],
          );
          if (!booking.rows[0]) throw httpError('That booking is not available on your account.', 404);
        }
        const inserted = await transaction.query(
          `INSERT INTO complaints
             (user_id, booking_id, subject, details, category, priority, status, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'medium', 'open', CURRENT_TIMESTAMP)
           RETURNING id, created_at, updated_at`,
          [
            req.user.id,
            parsed.data.bookingId,
            parsed.data.subject,
            parsed.data.description,
            parsed.data.category,
          ],
        );
        const created = inserted.rows[0];
        await transaction.query(
          `INSERT INTO complaint_history (complaint_id, actor_id, action, to_status)
           VALUES ($1, $2, 'created', 'open')`,
          [created.id, req.user.id],
        );
        const savedAttachments = [];
        for (const attachment of attachments) {
          const saved = await transaction.query(
            `INSERT INTO complaint_attachments
               (complaint_id, uploaded_by, original_name, content_type, file_size, sha256, file_data)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [
              created.id,
              req.user.id,
              attachment.name,
              attachment.contentType,
              attachment.fileSize,
              attachment.sha256,
              attachment.buffer,
            ],
          );
          savedAttachments.push({ id: Number(saved.rows[0].id), name: attachment.name });
        }
        await notifyAdminEvent(transaction, 'complaint.created', {
          entityId: String(created.id),
          actorId: req.user.id,
        });
        return {
          id: Number(created.id),
          reference: ticketReference(created),
          status: 'open',
          attachments: savedAttachments,
        };
      });
      return res.status(201).json({ success: true, data: ticket });
    }));

  router.get('/tickets/:id', requirePermission('support.tickets.view_own'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Ticket ID is invalid.' });
    const result = await database.query(
      `SELECT c.id, c.user_id, c.booking_id, c.subject, c.details, c.category, c.priority,
              c.status, c.resolution, c.created_at, c.updated_at, e.title AS event_title
       FROM complaints c
       LEFT JOIN bookings b ON b.id = c.booking_id
       LEFT JOIN events e ON e.id = b.event_id
       WHERE c.id = $1 AND c.user_id = $2`,
      [id.data, req.user.id],
    );
    const ticket = result.rows[0];
    if (!ticket) return res.status(404).json({ error: 'Support ticket not found.' });
    const [attachments, messages, history] = await Promise.all([
      database.query(
        `SELECT id, original_name, content_type, file_size, created_at
         FROM complaint_attachments WHERE complaint_id = $1 ORDER BY id`,
        [ticket.id],
      ),
      database.query(
        `SELECT m.id, m.sender_id, m.sender_role, m.message, m.created_at,
                u.full_name AS sender_name
         FROM complaint_messages m JOIN users u ON u.id = m.sender_id
         WHERE m.complaint_id = $1 ORDER BY m.created_at, m.id`,
        [ticket.id],
      ),
      database.query(
        `SELECT h.id, h.actor_id, u.full_name AS actor_name, h.action,
                h.from_status, h.to_status, h.reason, h.created_at
         FROM complaint_history h LEFT JOIN users u ON u.id = h.actor_id
         WHERE h.complaint_id = $1 ORDER BY h.created_at, h.id`,
        [ticket.id],
      ),
    ]);
    return res.json({
      success: true,
      data: {
        ...mapTicket(ticket),
        description: ticket.details,
        resolution: ticket.resolution,
        attachments: attachments.rows.map((file) => ({ ...file, id: Number(file.id) })),
        messages: messages.rows.map((message) => ({
          ...message,
          id: Number(message.id),
          senderId: Number(message.sender_id),
          senderRole: message.sender_role,
          senderName: message.sender_name,
        })),
        timeline: history.rows.map((entry) => ({ ...entry, id: Number(entry.id) })),
      },
    });
  }));

  router.get('/tickets/:id/attachments/:attachmentId', requirePermission('support.tickets.view_own'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const attachmentId = idSchema.safeParse(req.params.attachmentId);
    if (!id.success || !attachmentId.success) return res.status(400).json({ error: 'Attachment ID is invalid.' });
    const result = await database.query(
      `SELECT a.original_name, a.content_type, a.file_size, a.file_data
       FROM complaint_attachments a
       JOIN complaints c ON c.id = a.complaint_id
       WHERE a.id = $1 AND c.id = $2 AND c.user_id = $3`,
      [attachmentId.data, id.data, req.user.id],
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

  router.post('/tickets/:id/reply', requirePermission('support.tickets.reply_own'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = replySchema.safeParse(req.body || {});
    if (!id.success) return res.status(400).json({ error: 'Ticket ID is invalid.' });
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Reply is invalid.' });
    const message = await withRequiredTransaction(database, async (transaction) => {
      const selected = await transaction.query(
        'SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const ticket = selected.rows[0];
      if (!ticket) throw httpError('Support ticket not found.', 404);
      if (!['open', 'under_review', 'investigating'].includes(ticket.status)) {
        throw httpError('Reopen this ticket before replying.', 409);
      }
      const inserted = await transaction.query(
        `INSERT INTO complaint_messages (complaint_id, sender_id, sender_role, message)
         VALUES ($1, $2, $3, $4)
         RETURNING id, created_at`,
        [id.data, req.user.id, role, parsed.data.message],
      );
      await transaction.query('UPDATE complaints SET updated_at = CURRENT_TIMESTAMP WHERE id = $1', [id.data]);
      await transaction.query(
        `INSERT INTO complaint_history (complaint_id, actor_id, action, from_status, to_status, details)
         VALUES ($1, $2, $3, $4, $4, $5::jsonb)`,
        [id.data, req.user.id, `${role}_reply`, ticket.status, JSON.stringify({ messageId: inserted.rows[0].id })],
      );
      await notifyAdminEvent(transaction, 'complaint.reply_added', {
        entityId: `${id.data}:reply:${inserted.rows[0].id}`,
        relatedEntityId: id.data,
        actorId: req.user.id,
      });
      return { id: Number(inserted.rows[0].id), message: parsed.data.message, createdAt: inserted.rows[0].created_at };
    });
    return res.status(201).json({ success: true, data: message });
  }));

  router.post('/tickets/:id/close', requirePermission('support.tickets.reply_own'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Ticket ID is invalid.' });
    const result = await withRequiredTransaction(database, async (transaction) => {
      const selected = await transaction.query(
        'SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const ticket = selected.rows[0];
      if (!ticket) throw httpError('Support ticket not found.', 404);
      if (ticket.status === 'closed') throw httpError('This ticket is already closed.', 409);
      await transaction.query(
        `UPDATE complaints SET status = 'closed', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [id.data],
      );
      await transaction.query(
        `INSERT INTO complaint_history (complaint_id, actor_id, action, from_status, to_status)
         VALUES ($1, $2, $3, $4, 'closed')`,
        [id.data, req.user.id, `${role}_closed`, ticket.status],
      );
      return { id: id.data, status: 'closed' };
    });
    return res.json({ success: true, data: result });
  }));

  router.post('/tickets/:id/reopen', requirePermission('support.tickets.reply_own'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'Ticket ID is invalid.' });
    const result = await withRequiredTransaction(database, async (transaction) => {
      const selected = await transaction.query(
        'SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [id.data, req.user.id],
      );
      const ticket = selected.rows[0];
      if (!ticket) throw httpError('Support ticket not found.', 404);
      if (!['closed', 'resolved'].includes(ticket.status)) {
        throw httpError('Only a resolved or closed ticket can be reopened.', 409);
      }
      await transaction.query(
        `UPDATE complaints SET status = 'open', updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
        [id.data],
      );
      await transaction.query(
        `INSERT INTO complaint_history (complaint_id, actor_id, action, from_status, to_status)
         VALUES ($1, $2, $3, $4, 'open')`,
        [id.data, req.user.id, `${role}_reopened`, ticket.status],
      );
      return { id: id.data, status: 'open' };
    });
    return res.json({ success: true, data: result });
  }));

  return router;
}
