import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const idSchema = z.coerce.number().int().positive();
const amountSchema = z.coerce.number().finite().min(0).max(100000000);
const categorySchema = z.object({
  name: z.string().trim().min(1).max(100),
  budgetLimit: amountSchema,
}).strict();
const expenseSchema = z.object({
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  bookingId: z.coerce.number().int().positive().nullable().optional(),
  vendorId: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().trim().min(2).max(255),
  plannedAmount: amountSchema.nullable().optional(),
  actualAmount: amountSchema.nullable().optional(),
  expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).strict().superRefine((value, context) => {
  if (value.plannedAmount == null && value.actualAmount == null) {
    context.addIssue({ code: 'custom', message: 'Enter a planned amount or an actual expense.' });
  }
  if (value.expenseDate) {
    const date = new Date(`${value.expenseDate}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value.expenseDate) {
      context.addIssue({ code: 'custom', path: ['expenseDate'], message: 'Enter a valid expense date.' });
    }
  }
});
const taskSchema = z.object({
  bookingId: z.coerce.number().int().positive(),
  title: z.string().trim().min(2).max(160),
  details: z.string().trim().max(2000).optional().default(''),
  dueAt: z.string().trim().max(32).nullable().optional(),
}).strict();
const taskUpdateSchema = taskSchema.omit({ bookingId: true }).extend({
  status: z.enum(['pending', 'in_progress', 'completed', 'blocked']),
}).strict();

function invalidDateTime(value) {
  return value && Number.isNaN(Date.parse(value));
}

function validDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function httpError(message, status) {
  return Object.assign(new Error(message), { status, expose: true });
}

function isOrganizer(user) {
  return user?.role === 'provider' && Boolean(user?.is_organizer);
}

async function ownedEvent(database, organizerId, eventId) {
  const result = await database.query(
    'SELECT id, title, budget, start_date, end_date FROM events WHERE id = $1 AND organizer_id = $2 LIMIT 1',
    [eventId, organizerId],
  );
  return result.rows[0] || null;
}

async function audit(database, req, { actorId, action, entityId, details }) {
  await database.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
     VALUES ($1, $2, 'event', $3, $4::jsonb, $5, $6)`,
    [actorId, action, String(entityId), JSON.stringify(details || {}), req.ip || null, req.requestId || null],
  );
}

async function notify(database, { userId, title, message, relatedId, actorId, idempotencyKey }) {
  if (!userId || Number(userId) === Number(actorId)) return;
  const result = await database.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, 'event', 'event', $4, $5, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [userId, title, message, String(relatedId), idempotencyKey],
  );
  if (result.rows[0]) {
    await database.query(
      `INSERT INTO notification_history (notification_id, actor_id, action, details)
       VALUES ($1, $2, 'created', $3::jsonb)`,
      [result.rows[0].id, actorId, JSON.stringify({ source: 'event', channel: 'in_app' })],
    );
  }
}

async function validateExpenseRelations(database, organizerId, eventId, expense) {
  if (expense.categoryId) {
    const category = await database.query(
      'SELECT id FROM event_budget_categories WHERE id = $1 AND event_id = $2',
      [expense.categoryId, eventId],
    );
    if (!category.rows.length) return 'Budget category not found.';
  }
  if (expense.bookingId) {
    const booking = await database.query(
      `SELECT b.id, b.vendor_id FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.id = $1 AND b.event_id = $2 AND e.organizer_id = $3 LIMIT 1`,
      [expense.bookingId, eventId, organizerId],
    );
    if (!booking.rows[0]) return 'Booking not found for this event.';
    if (expense.vendorId && Number(expense.vendorId) !== Number(booking.rows[0].vendor_id)) {
      return 'Vendor must match the selected booking.';
    }
    expense.vendorId = Number(booking.rows[0].vendor_id);
  } else if (expense.vendorId) {
    const vendor = await database.query(
      `SELECT id FROM vendor_profiles
       WHERE id = $1 AND verification_status = 'verified'`,
      [expense.vendorId],
    );
    if (!vendor.rows.length) return 'Verified vendor not found.';
  }
  return null;
}

export function createPostgresOrganizerPlanningRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/overview', asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const result = await database.query(
      `WITH event_summary AS (
         SELECT COUNT(*)::int AS total_events,
                COUNT(*) FILTER (WHERE e.start_date >= NOW()
                  AND e.status NOT IN ('cancelled', 'completed'))::int AS upcoming_events,
                COUNT(*) FILTER (WHERE (e.status = 'in_progress'
                  OR (e.start_date <= NOW() AND e.end_date >= NOW()))
                  AND e.status NOT IN ('cancelled', 'completed'))::int AS ongoing_events,
                COALESCE(SUM(e.budget), 0) AS allocated_budget
         FROM events e WHERE e.organizer_id = $1
       ),
       booking_summary AS (
         SELECT COUNT(*)::int AS total_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('requested', 'under_review', 'quoted'))::int AS pending_bookings,
                COUNT(*) FILTER (WHERE b.status IN ('accepted', 'confirmed', 'in_progress'))::int AS confirmed_bookings,
                COUNT(*) FILTER (WHERE b.status = 'completed')::int AS completed_bookings
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1
       ),
       expense_summary AS (
         SELECT COALESCE(SUM(x.planned_amount), 0) AS planned_expenses,
                COALESCE(SUM(x.actual_amount), 0) AS actual_expenses
         FROM event_expenses x
         JOIN events e ON e.id = x.event_id
         WHERE e.organizer_id = $1
       ),
       message_summary AS (
         SELECT COUNT(*)::int AS unread_messages
         FROM messages m
         JOIN bookings b ON b.id = m.booking_id
         JOIN events e ON e.id = b.event_id
         WHERE e.organizer_id = $1 AND m.recipient_id = $1 AND m.read_at IS NULL
       ),
       notification_summary AS (
         SELECT COUNT(*)::int AS unread_notifications
         FROM notifications n WHERE n.user_id = $1 AND n.status <> 'read'
       )
       SELECT event_summary.*, booking_summary.*, expense_summary.*,
              message_summary.*, notification_summary.*
       FROM event_summary
       CROSS JOIN booking_summary
       CROSS JOIN expense_summary
       CROSS JOIN message_summary
       CROSS JOIN notification_summary`,
      [req.platformUser.id],
    );
    const row = result.rows[0];
    if (!row) throw new Error('PostgreSQL organizer overview query returned no result.');
    const allocated = Number(row.allocated_budget || 0);
    const actual = Number(row.actual_expenses || 0);
    return res.json({ data: {
      totalEvents: Number(row.total_events || 0),
      upcomingEvents: Number(row.upcoming_events || 0),
      ongoingEvents: Number(row.ongoing_events || 0),
      totalBookings: Number(row.total_bookings || 0),
      pendingBookings: Number(row.pending_bookings || 0),
      confirmedBookings: Number(row.confirmed_bookings || 0),
      completedBookings: Number(row.completed_bookings || 0),
      budget: {
        allocated,
        plannedExpenses: Number(row.planned_expenses || 0),
        actualExpenses: actual,
        remaining: allocated - actual,
      },
      unreadMessages: Number(row.unread_messages || 0),
      unreadNotifications: Number(row.unread_notifications || 0),
    } });
  }));

  router.get('/reports', asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const parsed = z.object({
      eventId: idSchema.optional(),
      dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).strict().safeParse(req.query);
    if (!parsed.success
      || parsed.data.dateFrom && !validDate(parsed.data.dateFrom)
      || parsed.data.dateTo && !validDate(parsed.data.dateTo)
      || parsed.data.dateFrom && parsed.data.dateTo && parsed.data.dateFrom > parsed.data.dateTo) {
      return res.status(400).json({ error: 'Report filters are invalid.' });
    }

    const values = [req.platformUser.id];
    const conditions = ['e.organizer_id = $1'];
    if (parsed.data.eventId) {
      values.push(parsed.data.eventId);
      conditions.push(`e.id = $${values.length}`);
    }
    if (parsed.data.dateFrom) {
      values.push(parsed.data.dateFrom);
      conditions.push(`e.start_date >= $${values.length}::date`);
    }
    if (parsed.data.dateTo) {
      values.push(parsed.data.dateTo);
      conditions.push(`e.start_date < ($${values.length}::date + INTERVAL '1 day')`);
    }

    const result = await database.query(
      `SELECT e.id, e.title, e.event_type, e.start_date, e.status, e.budget,
              (SELECT COUNT(*)::int FROM bookings b WHERE b.event_id = e.id) AS booking_count,
              (SELECT COALESCE(SUM(b.quoted_amount), 0)
               FROM bookings b
               WHERE b.event_id = e.id AND b.status IN ('accepted', 'confirmed', 'completed')) AS committed_amount,
              (SELECT COALESCE(SUM(x.planned_amount), 0)
               FROM event_expenses x WHERE x.event_id = e.id) AS planned_expenses,
              (SELECT COALESCE(SUM(x.actual_amount), 0)
               FROM event_expenses x WHERE x.event_id = e.id) AS actual_expenses
       FROM events e
       WHERE ${conditions.join(' AND ')}
       ORDER BY e.start_date DESC, e.id DESC`,
      values,
    );
    return res.json({ data: result.rows.map((row) => ({
      id: Number(row.id),
      title: row.title,
      type: row.event_type,
      startDate: row.start_date,
      status: row.status,
      budget: Number(row.budget || 0),
      bookingCount: Number(row.booking_count || 0),
      committedAmount: Number(row.committed_amount || 0),
      plannedExpenses: Number(row.planned_expenses || 0),
      actualExpenses: Number(row.actual_expenses || 0),
    })) });
  }));

  router.get('/favorites', requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const result = await database.query(
      `SELECT vp.id, vp.business_name, vp.city, vp.description, vp.verification_status,
              sc.name AS category
       FROM favorites f
       JOIN vendor_profiles vp ON vp.id = f.vendor_id
       LEFT JOIN service_categories sc ON sc.id = vp.category_id
       WHERE f.user_id = $1 AND vp.verification_status = 'verified'
       ORDER BY f.created_at DESC`,
      [req.platformUser.id],
    );
    return res.json({ data: result.rows.map((row) => ({
      id: Number(row.id),
      name: row.business_name,
      category: row.category || 'General',
      city: row.city || '',
      description: row.description || '',
      verified: true,
    })) });
  }));

  router.post('/favorites', requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const parsed = z.object({ vendorId: idSchema }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'A valid vendor ID is required.' });
    const vendor = await database.query(
      `SELECT id FROM vendor_profiles
       WHERE id = $1 AND verification_status = 'verified'`,
      [parsed.data.vendorId],
    );
    if (!vendor.rows[0]) return res.status(404).json({ error: 'Verified vendor not found.' });
    const created = await database.query(
      `INSERT INTO favorites (user_id, vendor_id) VALUES ($1, $2)
       ON CONFLICT (user_id, vendor_id) DO NOTHING RETURNING id`,
      [req.platformUser.id, vendor.rows[0].id],
    );
    if (!created.rows[0]) return res.status(409).json({ error: 'Vendor is already saved.' });
    return res.status(201).json({ data: {
      id: Number(created.rows[0].id),
      vendorId: Number(vendor.rows[0].id),
    } });
  }));

  router.delete('/favorites/:vendorId', requirePermission('favorites.manage_own'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const vendorId = idSchema.safeParse(req.params.vendorId);
    if (!vendorId.success) return res.status(400).json({ error: 'Vendor ID is invalid.' });
    const deleted = await database.query(
      'DELETE FROM favorites WHERE user_id = $1 AND vendor_id = $2 RETURNING vendor_id',
      [req.platformUser.id, vendorId.data],
    );
    if (!deleted.rows[0]) return res.status(404).json({ error: 'Saved vendor not found.' });
    return res.status(204).end();
  }));

  router.get('/messages', requirePermission('messages.view'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const result = await database.query(
      `SELECT m.id, m.booking_id, m.sender_id, m.recipient_id, m.subject, m.body, m.read_at, m.created_at,
              sender.full_name AS sender_name, recipient.full_name AS recipient_name,
              e.id AS event_id, e.title AS event_title, vp.business_name AS vendor_name
       FROM messages m
       JOIN bookings b ON b.id = m.booking_id
       JOIN events e ON e.id = b.event_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       JOIN users sender ON sender.id = m.sender_id
       JOIN users recipient ON recipient.id = m.recipient_id
       WHERE e.organizer_id = $1 AND (m.sender_id = $1 OR m.recipient_id = $1)
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 100`,
      [req.platformUser.id],
    );
    return res.json({ data: result.rows.map((row) => ({
      id: Number(row.id),
      bookingId: Number(row.booking_id),
      eventId: Number(row.event_id),
      eventTitle: row.event_title,
      vendorName: row.vendor_name,
      senderId: Number(row.sender_id),
      recipientId: Number(row.recipient_id),
      sender: row.sender_name,
      recipient: row.recipient_name,
      subject: row.subject || '',
      body: row.body,
      read: Boolean(row.read_at),
      createdAt: row.created_at,
    })) });
  }));

  router.post('/messages', requirePermission('messages.send'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const parsed = z.object({
      bookingId: idSchema,
      body: z.string().trim().min(1).max(4000),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message details are invalid.' });
    }
    const bookingResult = await database.query(
      `SELECT b.id, e.id AS event_id, e.title AS event_title,
              vp.user_id AS vendor_user_id, vp.business_name AS vendor_name
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE b.id = $1 AND e.organizer_id = $2
         AND b.status NOT IN ('cancelled', 'rejected')
       LIMIT 1`,
      [parsed.data.bookingId, req.platformUser.id],
    );
    const booking = bookingResult.rows[0];
    if (!booking) return res.status(404).json({ error: 'Active vendor booking not found.' });

    const messageId = await database.inTransaction(async (tx) => {
      const created = await tx.query(
        `INSERT INTO messages (sender_id, recipient_id, booking_id, subject, body)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [
          req.platformUser.id,
          booking.vendor_user_id,
          booking.id,
          `Event update: ${booking.event_title}`.slice(0, 180),
          parsed.data.body,
        ],
      );
      const id = Number(created.rows[0].id);
      const notification = await tx.query(
        `INSERT INTO notifications
           (user_id, title, message, notification_type, related_entity_type, related_entity_id,
            idempotency_key, delivery_channel, delivery_status)
         VALUES ($1, $2, $3, 'booking', 'booking', $4, $5, 'in_app', 'delivered')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING id`,
        [
          booking.vendor_user_id,
          'New organizer message',
          `New message about ${booking.event_title}.`,
          String(booking.id),
          `organizer-message:${id}`,
        ],
      );
      if (notification.rows[0]) {
        await tx.query(
          `INSERT INTO notification_history (notification_id, actor_id, action, details)
           VALUES ($1, $2, 'created', $3::jsonb)`,
          [notification.rows[0].id, req.platformUser.id, JSON.stringify({ source: 'booking', channel: 'in_app' })],
        );
      }
      await tx.query(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
         VALUES ($1, 'organizer.message_sent', 'booking', $2, $3::jsonb, $4, $5)`,
        [
          req.platformUser.id,
          String(booking.id),
          JSON.stringify({ messageId: id }),
          req.ip || null,
          req.requestId || null,
        ],
      );
      return id;
    });
    return res.status(201).json({ data: {
      id: messageId,
      bookingId: Number(booking.id),
      eventId: Number(booking.event_id),
      status: 'sent',
    } });
  }));

  router.post('/messages/:id/read', requirePermission('messages.view'), asyncHandler(async (req, res) => {
    if (!isOrganizer(req.platformUser)) {
      return res.status(403).json({ error: 'Organizer access is required.' });
    }
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return res.status(400).json({ error: 'A valid message ID is required.' });
    const updated = await database.query(
      `UPDATE messages m SET read_at = COALESCE(m.read_at, NOW())
       FROM bookings b JOIN events e ON e.id = b.event_id
       WHERE m.id = $1 AND m.recipient_id = $2 AND m.booking_id = b.id
         AND e.organizer_id = $2
       RETURNING m.id`,
      [id.data, req.platformUser.id],
    );
    if (!updated.rows[0]) return res.status(404).json({ error: 'Message not found.' });
    return res.json({ data: { id: id.data, read: true } });
  }));

  router.get('/events/:eventId/budget', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'A valid event ID is required.' });
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const [categoryResult, expenseResult] = await Promise.all([
      database.query(
        `SELECT id, name, budget_limit, created_at, updated_at
         FROM event_budget_categories WHERE event_id = $1 ORDER BY name`,
        [eventId.data],
      ),
      database.query(
        `SELECT x.id, x.category_id, x.booking_id, x.vendor_id, x.description,
                x.planned_amount, x.actual_amount, x.expense_date, x.created_at,
                c.name AS category_name, vp.business_name AS vendor_name
         FROM event_expenses x
         LEFT JOIN event_budget_categories c ON c.id = x.category_id
         LEFT JOIN vendor_profiles vp ON vp.id = x.vendor_id
         WHERE x.event_id = $1 ORDER BY x.expense_date DESC NULLS LAST, x.id DESC`,
        [eventId.data],
      ),
    ]);
    const categories = categoryResult.rows.map((row) => ({
      ...row,
      id: Number(row.id),
      budgetLimit: Number(row.budget_limit),
    }));
    const expenses = expenseResult.rows.map((row) => ({
      ...row,
      id: Number(row.id),
      categoryId: row.category_id === null ? null : Number(row.category_id),
      bookingId: row.booking_id === null ? null : Number(row.booking_id),
      vendorId: row.vendor_id === null ? null : Number(row.vendor_id),
      plannedAmount: row.planned_amount === null ? null : Number(row.planned_amount),
      actualAmount: row.actual_amount === null ? null : Number(row.actual_amount),
      expenseDate: row.expense_date,
    }));
    const planned = expenses.reduce((sum, expense) => sum + (expense.plannedAmount || 0), 0);
    const actual = expenses.reduce((sum, expense) => sum + (expense.actualAmount || 0), 0);
    const budget = Number(event.budget || 0);
    return res.json({
      data: {
        event: { id: Number(event.id), title: event.title, budget },
        categories,
        expenses,
        summary: { planned, actual, remaining: budget - actual },
      },
    });
  }));

  router.post('/events/:eventId/budget/categories', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const parsed = categorySchema.safeParse(req.body || {});
    if (!eventId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Budget category details are invalid.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    try {
      const result = await database.query(
        `INSERT INTO event_budget_categories (event_id, name, budget_limit)
         VALUES ($1, $2, $3) RETURNING id`,
        [eventId.data, parsed.data.name, parsed.data.budgetLimit],
      );
      return res.status(201).json({ data: { id: Number(result.rows[0].id), ...parsed.data } });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'That budget category already exists for this event.' });
      }
      throw error;
    }
  }));

  router.patch('/events/:eventId/budget/categories/:categoryId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const categoryId = idSchema.safeParse(req.params.categoryId);
    const parsed = categorySchema.safeParse(req.body || {});
    if (!eventId.success || !categoryId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Budget category details are invalid.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    try {
      const result = await database.query(
        `UPDATE event_budget_categories SET name = $1, budget_limit = $2
         WHERE id = $3 AND event_id = $4 RETURNING id`,
        [parsed.data.name, parsed.data.budgetLimit, categoryId.data, eventId.data],
      );
      if (!result.rowCount) return res.status(404).json({ error: 'Budget category not found.' });
      return res.json({ data: { id: categoryId.data, ...parsed.data } });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'That budget category already exists for this event.' });
      }
      throw error;
    }
  }));

  router.delete('/events/:eventId/budget/categories/:categoryId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const categoryId = idSchema.safeParse(req.params.categoryId);
    if (!eventId.success || !categoryId.success) {
      return res.status(400).json({ error: 'A valid event and category ID are required.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const usage = await database.query(
      'SELECT COUNT(*) AS total FROM event_expenses WHERE event_id = $1 AND category_id = $2',
      [eventId.data, categoryId.data],
    );
    if (Number(usage.rows[0]?.total || 0)) {
      return res.status(409).json({ error: 'Move or remove expenses in this category before deleting it.' });
    }
    const result = await database.query(
      'DELETE FROM event_budget_categories WHERE id = $1 AND event_id = $2 RETURNING id',
      [categoryId.data, eventId.data],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Budget category not found.' });
    return res.status(204).end();
  }));

  router.post('/events/:eventId/expenses', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const parsed = expenseSchema.safeParse(req.body || {});
    if (!eventId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Expense details are invalid.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const expense = { ...parsed.data };
    const relationError = await validateExpenseRelations(database, req.platformUser.id, eventId.data, expense);
    if (relationError) return res.status(400).json({ error: relationError });
    const result = await database.query(
      `INSERT INTO event_expenses
         (event_id, category_id, booking_id, vendor_id, description, planned_amount,
          actual_amount, expense_date, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [eventId.data, expense.categoryId || null, expense.bookingId || null, expense.vendorId || null,
        expense.description, expense.plannedAmount ?? null, expense.actualAmount ?? null,
        expense.expenseDate || null, req.platformUser.id],
    );
    return res.status(201).json({
      data: { id: Number(result.rows[0].id), eventId: eventId.data, ...expense },
    });
  }));

  router.patch('/events/:eventId/expenses/:expenseId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const expenseId = idSchema.safeParse(req.params.expenseId);
    const parsed = expenseSchema.safeParse(req.body || {});
    if (!eventId.success || !expenseId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Expense details are invalid.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const expense = { ...parsed.data };
    const relationError = await validateExpenseRelations(database, req.platformUser.id, eventId.data, expense);
    if (relationError) return res.status(400).json({ error: relationError });
    const result = await database.query(
      `UPDATE event_expenses
       SET category_id = $1, booking_id = $2, vendor_id = $3, description = $4,
           planned_amount = $5, actual_amount = $6, expense_date = $7
       WHERE id = $8 AND event_id = $9 RETURNING id`,
      [expense.categoryId || null, expense.bookingId || null, expense.vendorId || null,
        expense.description, expense.plannedAmount ?? null, expense.actualAmount ?? null,
        expense.expenseDate || null, expenseId.data, eventId.data],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Expense not found.' });
    return res.json({ data: { id: expenseId.data, eventId: eventId.data, ...expense } });
  }));

  router.delete('/events/:eventId/expenses/:expenseId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const expenseId = idSchema.safeParse(req.params.expenseId);
    if (!eventId.success || !expenseId.success) {
      return res.status(400).json({ error: 'A valid event and expense ID are required.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const result = await database.query(
      'DELETE FROM event_expenses WHERE id = $1 AND event_id = $2 RETURNING id',
      [expenseId.data, eventId.data],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Expense not found.' });
    return res.status(204).end();
  }));

  router.get('/events/:eventId/tasks', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    if (!eventId.success) return res.status(400).json({ error: 'A valid event ID is required.' });
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const result = await database.query(
      `SELECT t.id, t.booking_id, t.title, t.details, t.due_at, t.status, t.created_at, t.updated_at,
              b.service_description, vp.business_name AS vendor_name
       FROM event_vendor_tasks t
       JOIN bookings b ON b.id = t.booking_id
       JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE t.event_id = $1 ORDER BY t.due_at NULLS LAST, t.id DESC`,
      [eventId.data],
    );
    return res.json({
      data: result.rows.map((row) => ({ ...row, id: Number(row.id), bookingId: Number(row.booking_id) })),
    });
  }));

  router.post('/events/:eventId/tasks', asyncHandler(async (req, res) => {
    if (typeof database.inTransaction !== 'function') {
      throw new TypeError('A transactional PostgreSQL database adapter is required for organizer tasks.');
    }
    const eventId = idSchema.safeParse(req.params.eventId);
    const parsed = taskSchema.safeParse(req.body || {});
    if (!eventId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Task details are invalid.' });
    }
    if (invalidDateTime(parsed.data.dueAt)) return res.status(400).json({ error: 'Enter a valid task deadline.' });
    const event = await ownedEvent(database, req.platformUser.id, eventId.data);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const bookingResult = await database.query(
      `SELECT b.id, b.status, vp.user_id AS vendor_user_id, vp.business_name
       FROM bookings b JOIN vendor_profiles vp ON vp.id = b.vendor_id
       WHERE b.id = $1 AND b.event_id = $2 LIMIT 1`,
      [parsed.data.bookingId, eventId.data],
    );
    const booking = bookingResult.rows[0];
    if (!booking || ['cancelled', 'rejected'].includes(booking.status)) {
      return res.status(404).json({ error: 'Active vendor booking not found for this event.' });
    }
    const task = await database.inTransaction(async (transaction) => {
      const inserted = await transaction.query(
        `INSERT INTO event_vendor_tasks (event_id, booking_id, title, details, due_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [eventId.data, booking.id, parsed.data.title, parsed.data.details || null,
          parsed.data.dueAt || null, req.platformUser.id],
      );
      const id = Number(inserted.rows[0].id);
      await notify(transaction, {
        userId: booking.vendor_user_id,
        title: 'Event preparation task',
        message: `${event.title}: ${parsed.data.title}`,
        relatedId: eventId.data,
        actorId: req.platformUser.id,
        idempotencyKey: `organizer-task:${id}`,
      });
      await audit(transaction, req, {
        actorId: req.platformUser.id,
        action: 'organizer.vendor_task_created',
        entityId: eventId.data,
        details: { taskId: id, bookingId: Number(booking.id) },
      });
      return id;
    });
    return res.status(201).json({
      data: {
        id: task,
        eventId: eventId.data,
        ...parsed.data,
        status: 'pending',
        vendorName: booking.business_name,
      },
    });
  }));

  router.patch('/events/:eventId/tasks/:taskId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const taskId = idSchema.safeParse(req.params.taskId);
    const parsed = taskUpdateSchema.safeParse(req.body || {});
    if (!eventId.success || !taskId.success || !parsed.success) {
      return res.status(400).json({ error: parsed.error?.issues[0]?.message || 'Task details are invalid.' });
    }
    if (invalidDateTime(parsed.data.dueAt)) return res.status(400).json({ error: 'Enter a valid task deadline.' });
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const result = await database.query(
      `UPDATE event_vendor_tasks
       SET title = $1, details = $2, due_at = $3, status = $4
       WHERE id = $5 AND event_id = $6 RETURNING id`,
      [parsed.data.title, parsed.data.details || null, parsed.data.dueAt || null,
        parsed.data.status, taskId.data, eventId.data],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Vendor task not found.' });
    return res.json({ data: { id: taskId.data, eventId: eventId.data, ...parsed.data } });
  }));

  router.delete('/events/:eventId/tasks/:taskId', asyncHandler(async (req, res) => {
    const eventId = idSchema.safeParse(req.params.eventId);
    const taskId = idSchema.safeParse(req.params.taskId);
    if (!eventId.success || !taskId.success) {
      return res.status(400).json({ error: 'A valid event and task ID are required.' });
    }
    if (!await ownedEvent(database, req.platformUser.id, eventId.data)) {
      return res.status(404).json({ error: 'Event not found.' });
    }
    const result = await database.query(
      'DELETE FROM event_vendor_tasks WHERE id = $1 AND event_id = $2 RETURNING id',
      [taskId.data, eventId.data],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Vendor task not found.' });
    return res.status(204).end();
  }));

  router.get('/notifications', asyncHandler(async (req, res) => {
    const [items, unread] = await Promise.all([
      database.query(
        `SELECT id, title, message, notification_type, related_entity_type, related_entity_id, status, created_at
         FROM notifications
         WHERE user_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
        [req.platformUser.id],
      ),
      database.query(
        'SELECT COUNT(*)::integer AS total FROM notifications WHERE user_id = $1 AND status <> $2',
        [req.platformUser.id, 'read'],
      ),
    ]);
    return res.json({
      success: true,
      unreadCount: Number(unread.rows[0]?.total || 0),
      data: items.rows.map((row) => ({
        id: Number(row.id),
        title: row.title,
        message: row.message,
        type: row.notification_type,
        relatedType: row.related_entity_type,
        relatedId: row.related_entity_id,
        read: row.status === 'read',
        status: row.status,
        createdAt: row.created_at,
      })),
    });
  }));

  router.post('/notifications/:id/read', asyncHandler(async (req, res) => {
    const notificationId = idSchema.safeParse(req.params.id);
    if (!notificationId.success) {
      return res.status(400).json({ error: 'A valid notification ID is required.' });
    }
    const exists = await database.inTransaction(async (tx) => {
      const changed = await tx.query(
        `UPDATE notifications
         SET status = 'read', read_at = COALESCE(read_at, NOW())
         WHERE id = $1 AND user_id = $2 AND status <> 'read'
         RETURNING id`,
        [notificationId.data, req.platformUser.id],
      );
      if (changed.rows[0]) {
        await tx.query(
          `INSERT INTO notification_history (notification_id, actor_id, action)
           VALUES ($1, $2, 'read')`,
          [notificationId.data, req.platformUser.id],
        );
        return true;
      }
      const existing = await tx.query(
        'SELECT id FROM notifications WHERE id = $1 AND user_id = $2',
        [notificationId.data, req.platformUser.id],
      );
      return Boolean(existing.rows[0]);
    });
    if (!exists) return res.status(404).json({ error: 'Notification not found.' });
    return res.json({ data: { id: notificationId.data, read: true } });
  }));

  router.post('/notifications/read-all', asyncHandler(async (req, res) => {
    const result = await database.inTransaction(async (tx) => tx.query(
      `WITH changed AS (
         UPDATE notifications
         SET status = 'read', read_at = COALESCE(read_at, NOW())
         WHERE user_id = $1 AND status <> 'read'
         RETURNING id
       ),
       history AS (
         INSERT INTO notification_history (notification_id, actor_id, action)
         SELECT id, $1, 'read' FROM changed
         RETURNING notification_id
       )
       SELECT COUNT(*)::integer AS changed FROM changed`,
      [req.platformUser.id],
    ));
    return res.json({ data: { changed: Number(result.rows[0]?.changed || 0) } });
  }));

  return router;
}
