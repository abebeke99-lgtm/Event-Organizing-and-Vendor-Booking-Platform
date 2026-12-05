import { Router } from 'express';
import { z } from 'zod';
import { normalizeDatabaseAdapter } from '../db.js';
import { getRequestId } from '../lib/requestContext.js';
import { sanitizeAuditDetails } from '../lib/auditSanitizer.js';
import { isNotificationEmailConfigured, sendNotificationEmail } from '../lib/notificationService.js';
import { hasPermission } from '../lib/rbac.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requirePermission } from '../middleware/rbac.js';

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(120).optional().default(''),
  type: z.string().trim().max(60).optional().default(''),
  read: z.enum(['true', 'false']).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortBy: z.enum(['created_at', 'title', 'notification_type', 'delivery_status']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict();
const notificationTypes = [
  'user_registration', 'provider_registration', 'vendor_verification',
  'provider_verification', 'booking', 'payment', 'refund', 'complaint',
  'announcement', 'system_alert', 'system', 'event', 'vendor', 'review',
];
const campaignFieldShape = {
  title: z.string().trim().min(3).max(180).refine((value) => !/[\r\n]/.test(value)),
  message: z.string().trim().min(3).max(5000),
  notificationType: z.enum(notificationTypes),
  recipientType: z.enum(['all', 'customers', 'providers', 'administrators', 'selected']),
  recipientIds: z.array(z.coerce.number().int().positive()).max(100).default([]),
  channel: z.enum(['in_app', 'email']),
  scheduledAt: z.string().datetime({ offset: true }).nullable(),
  isActive: z.boolean(),
};
function validateRecipientSelection(value, context) {
  if (value.recipientType === 'selected' && !value.recipientIds.length) {
    context.addIssue({ code: 'custom', path: ['recipientIds'], message: 'Select at least one recipient.' });
  }
  if (value.recipientType !== 'selected' && value.recipientIds.length) {
    context.addIssue({ code: 'custom', path: ['recipientIds'], message: 'Recipient IDs are only valid for selected users.' });
  }
}
const campaignFieldsSchema = z.object(campaignFieldShape).strict().superRefine(validateRecipientSelection);
const createCampaignSchema = z.object({
  ...campaignFieldShape,
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{16,120}$/),
}).strict().superRefine(validateRecipientSelection);
const managementPageSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  kind: z.enum(['notification', 'campaign']).optional(),
  q: z.string().trim().max(120).optional().default(''),
  type: z.enum(notificationTypes).optional(),
  read: z.enum(['true', 'false']).optional(),
  sender: z.string().trim().max(100).optional().default(''),
  deliveryStatus: z.enum(['pending', 'delivered', 'partial', 'failed', 'cancelled']).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortBy: z.enum(['created_at', 'title', 'notification_type', 'delivery_status']).default('created_at'),
  sortDirection: z.enum(['asc', 'desc']).default('desc'),
}).strict();
const recipientOptionsSchema = z.object({
  q: z.string().trim().max(100).optional().default(''),
  type: z.enum(['customers', 'providers', 'administrators']).optional(),
}).strict();
const bulkActionSchema = z.object({
  action: z.enum(['read', 'unread', 'archive']),
  items: z.array(z.object({
    kind: z.enum(['notification', 'campaign']),
    id: z.coerce.number().int().positive(),
  }).strict()).min(1).max(100),
}).strict();
const announcementSchema = z.object({
  title: z.string().trim().min(3).max(180).refine((value) => !/[\r\n]/.test(value)),
  message: z.string().trim().min(3).max(5000),
  channel: z.enum(['in_app', 'email']).default('in_app'),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._:-]{16,120}$/),
}).strict();
const idSchema = z.coerce.number().int().positive();
const relatedPaths = Object.freeze({
  booking: '/admin/bookings',
  event: '/admin/events',
  vendor: '/admin/vendors',
  complaint: '/admin/complaints',
  payment: '/admin/payments',
  review: '/admin/reviews',
  user: '/admin/users',
});
const managementOrderColumns = Object.freeze({
  created_at: 'created_at',
  title: 'title',
  notification_type: 'notification_type',
  delivery_status: 'delivery_status',
});
const managementRecordsCte = `
  WITH records AS (
    SELECT 'notification'::text AS kind, n.id::bigint AS target_id,
           n.title, n.message, n.notification_type,
           COALESCE((
             SELECT u.full_name
             FROM notification_history h
             LEFT JOIN users u ON u.id = h.actor_id
             WHERE h.notification_id = n.id AND h.action = 'created'
             ORDER BY h.created_at, h.id LIMIT 1
           ), 'System') AS sender,
           COALESCE(recipient_user.full_name, 'Deleted account')::text AS recipient,
           n.created_at, n.delivery_status,
           (n.status = 'read') AS is_read,
           n.delivery_channel, n.delivery_attempts,
           FALSE AS can_edit, (n.user_id = $1) AS can_archive,
           NULL::text AS campaign_status, 1::integer AS recipient_count,
           CASE WHEN n.status = 'read' THEN 1 ELSE 0 END::integer AS read_count,
           CASE WHEN n.status = 'read' THEN 0 ELSE 1 END::integer AS unread_count,
           n.read_at, n.archived_at, NULL::timestamptz AS scheduled_at, TRUE AS is_active
    FROM notifications n
    LEFT JOIN users recipient_user ON recipient_user.id = n.user_id
    WHERE n.archived_at IS NULL
      AND (n.campaign_id IS NULL OR ($2::boolean = FALSE AND n.user_id = $1))
      AND ($2::boolean = TRUE OR n.user_id = $1)
    UNION ALL
    SELECT 'campaign'::text AS kind, c.id::bigint AS target_id,
           c.title, c.message, c.notification_type,
           COALESCE(u.full_name, 'Administrator') AS sender,
           c.recipient_type::text AS recipient,
           c.created_at,
           CASE
             WHEN c.status IN ('scheduled', 'processing') THEN 'pending'
             WHEN c.status = 'cancelled' THEN 'cancelled'
             WHEN delivery.failed > 0 AND delivery.delivered > 0 THEN 'partial'
             WHEN delivery.failed > 0 OR delivery.total = 0 THEN 'failed'
             ELSE 'delivered'
           END AS delivery_status,
           (delivery.total > 0 AND delivery.unread = 0) AS is_read,
           c.delivery_channel, delivery.attempts AS delivery_attempts,
           (c.status = 'scheduled') AS can_edit, TRUE AS can_archive,
           c.status AS campaign_status,
           jsonb_array_length(c.recipient_ids)::integer AS recipient_count,
           delivery.read_count, delivery.unread AS unread_count,
           NULL::timestamptz AS read_at, c.archived_at, c.scheduled_at, c.is_active
    FROM notification_campaigns c
    LEFT JOIN users u ON u.id = c.created_by
    LEFT JOIN LATERAL (
      SELECT COUNT(*)::integer AS total,
             COUNT(*) FILTER (WHERE n.delivery_status = 'delivered')::integer AS delivered,
             COUNT(*) FILTER (WHERE n.delivery_status = 'failed')::integer AS failed,
             COUNT(*) FILTER (WHERE n.status = 'read')::integer AS read_count,
             COUNT(*) FILTER (WHERE n.status <> 'read')::integer AS unread,
             COALESCE(SUM(n.delivery_attempts), 0)::integer AS attempts
      FROM notifications n WHERE n.campaign_id = c.id
    ) delivery ON TRUE
    WHERE c.archived_at IS NULL AND $2::boolean = TRUE
  )
`;

function sendError(req, res, status, english, amharic) {
  return res.status(status).json({ error: req.language === 'am' ? amharic : english });
}

function validDate(value) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function relatedUrl(type, id) {
  const base = relatedPaths[type];
  if (!base || !/^\d+$/.test(String(id || ''))) return null;
  return `${base}?focus=${encodeURIComponent(String(id))}`;
}

function notificationServices(req) {
  return req.app?.locals?.notificationServices || {};
}

async function writeAudit(transaction, req, {
  actorId,
  action,
  entityId,
  details,
  entityType = 'notification',
}) {
  await transaction.query(
    `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details, ip_address, request_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
    [
      actorId,
      action,
      entityType,
      String(entityId),
      JSON.stringify(sanitizeAuditDetails(details)),
      req.ip || null,
      getRequestId(),
    ],
  );
}

async function addHistory(transaction, { notificationId, actorId, action, details = null }) {
  await transaction.query(
    `INSERT INTO notification_history (notification_id, actor_id, action, details)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [notificationId, actorId, action, details === null ? null : JSON.stringify(details)],
  );
}

function safeDeliveryError(error) {
  return String(error?.code || error?.name || 'EMAIL_DELIVERY_FAILED').slice(0, 100);
}

function storedRecipientIds(value) {
  if (Array.isArray(value)) return value.map(Number).filter(Number.isSafeInteger);
  if (typeof value !== 'string') return [];
  try {
    return storedRecipientIds(JSON.parse(value));
  } catch (error) {
    throw new Error('Stored notification campaign recipients are invalid.', { cause: error });
  }
}

function recipientRoleCondition(type) {
  if (type === 'customers') {
    return `EXISTS (
      SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = u.id AND LOWER(r.name) IN ('customer', 'customers')
    )`;
  }
  if (type === 'providers') {
    return `EXISTS (
      SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = u.id
        AND LOWER(r.name) IN ('provider', 'providers', 'vendor', 'organizer', 'event organizer')
        AND r.is_admin = FALSE
    )`;
  }
  if (type === 'administrators') {
    return `EXISTS (
      SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = u.id AND r.is_admin = TRUE AND r.is_active = TRUE
    )`;
  }
  return '';
}

async function resolveRecipients(database, type, ids = []) {
  const uniqueIds = [...new Set(ids.map(Number))];
  if (type === 'selected') {
    const result = await database.query(
      `SELECT id, email FROM users WHERE status = 'active' AND id = ANY($1::bigint[]) ORDER BY id`,
      [uniqueIds],
    );
    if (result.rows.length !== uniqueIds.length) {
      throw Object.assign(new Error('Some selected recipients are unavailable or inactive.'), { status: 400 });
    }
    return result.rows;
  }
  const roleFilter = recipientRoleCondition(type);
  const result = await database.query(
    `SELECT DISTINCT u.id, u.email FROM users u
     WHERE u.status = 'active' ${roleFilter ? `AND ${roleFilter}` : ''}
     ORDER BY u.id LIMIT 5001`,
  );
  if (result.rows.length > 5000) {
    throw Object.assign(new Error('This audience exceeds the 5,000-recipient limit. Select a smaller audience.'), {
      status: 413,
    });
  }
  return result.rows;
}

function isFutureDateTime(value) {
  return value === null || new Date(value).getTime() > Date.now();
}

export function createPostgresAdminNotificationsRouter({ database }) {
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (!normalizedDatabase || typeof normalizedDatabase.query !== 'function') {
    throw new TypeError('A PostgreSQL database adapter is required.');
  }
  const router = Router();

  router.get('/notifications/options', requirePermission('notifications.view'), asyncHandler(async (req, res) => {
    const services = notificationServices(req);
    const configured = services.emailConfigured || isNotificationEmailConfigured;
    return res.json({ data: { channels: ['in_app', ...(configured() ? ['email'] : [])] } });
  }));

  router.get('/notifications/recipients', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const parsed = recipientOptionsSchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(req, res, 400, 'Recipient search is invalid.', 'የተቀባይ ፍለጋው ትክክል አይደለም።');
    }
    const { q, type } = parsed.data;
    const values = [];
    const clauses = ["u.status = 'active'"];
    if (type) clauses.push(recipientRoleCondition(type));
    if (q) {
      values.push(`%${q}%`);
      clauses.push(`(u.full_name ILIKE $${values.length} OR u.email ILIKE $${values.length})`);
    }
    const recipients = await database.query(
      `SELECT DISTINCT u.id, u.full_name
       FROM users u WHERE ${clauses.join(' AND ')}
       ORDER BY u.full_name NULLS LAST, u.id LIMIT 50`,
      values,
    );
    return res.json({
      data: recipients.rows.map((row) => ({ id: Number(row.id), name: row.full_name || 'Unnamed user' })),
    });
  }));

  router.get('/notifications/management', requirePermission('notifications.view'), asyncHandler(async (req, res) => {
    const parsed = managementPageSchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(req, res, 400, 'Notification filters are invalid.', 'የማሳወቂያ ማጣሪያዎች ትክክል አይደሉም።');
    }
    const filters = parsed.data;
    if ((filters.dateFrom && !validDate(filters.dateFrom)) || (filters.dateTo && !validDate(filters.dateTo))) {
      return sendError(req, res, 400, 'Enter a valid notification date.', 'ትክክለኛ የማሳወቂያ ቀን ያስገቡ።');
    }
    if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
      return sendError(req, res, 400, 'The start date must be on or before the end date.', 'የመጀመሪያው ቀን ከመጨረሻው ቀን በፊት ወይም እኩል መሆን አለበት።');
    }
    const canManage = hasPermission(req.user?.permissions || [], 'notifications.manage');
    const values = [req.admin.id, canManage];
    const conditions = [];
    const bind = (value) => {
      values.push(value);
      return `$${values.length}`;
    };
    if (filters.kind) conditions.push(`kind = ${bind(filters.kind)}`);
    if (filters.q) {
      const value = bind(`%${filters.q}%`);
      conditions.push(`(title ILIKE ${value} OR message ILIKE ${value})`);
    }
    if (filters.type) conditions.push(`notification_type = ${bind(filters.type)}`);
    if (filters.read !== undefined) conditions.push(`is_read = ${bind(filters.read === 'true')}`);
    if (filters.sender) conditions.push(`sender ILIKE ${bind(`%${filters.sender}%`)}`);
    if (filters.deliveryStatus) conditions.push(`delivery_status = ${bind(filters.deliveryStatus)}`);
    if (filters.dateFrom) conditions.push(`created_at >= (${bind(filters.dateFrom)}::date::timestamp AT TIME ZONE 'UTC')`);
    if (filters.dateTo) conditions.push(`created_at < ((${bind(filters.dateTo)}::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'UTC')`);
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const count = await database.query(
      `${managementRecordsCte} SELECT COUNT(*)::integer AS total FROM records ${where}`,
      values,
    );
    const summary = await database.query(
      `${managementRecordsCte}
       SELECT COUNT(*)::integer AS total,
              COALESCE(SUM(CASE WHEN kind = 'notification' AND can_archive THEN unread_count ELSE 0 END), 0)::integer AS unread,
              COUNT(*) FILTER (WHERE kind = 'notification')::integer AS notification_count,
              COUNT(*) FILTER (WHERE kind = 'campaign')::integer AS campaign_count,
              COUNT(*) FILTER (WHERE notification_type = 'announcement')::integer AS announcements,
              COUNT(*) FILTER (WHERE notification_type IN ('system', 'system_alert'))::integer AS system_alerts
       FROM records`,
      [req.admin.id, canManage],
    );
    const orderColumn = managementOrderColumns[filters.sortBy];
    const orderDirection = filters.sortDirection.toUpperCase();
    const listValues = [...values, filters.pageSize, (filters.page - 1) * filters.pageSize];
    const rows = await database.query(
      `${managementRecordsCte}
       SELECT kind, target_id, title, message, notification_type, sender, recipient,
              created_at, delivery_status, is_read, delivery_channel, delivery_attempts,
              can_edit, can_archive, campaign_status, recipient_count, read_count,
              unread_count, read_at, scheduled_at, is_active
       FROM records ${where}
       ORDER BY ${orderColumn} ${orderDirection}, target_id DESC
       LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
      listValues,
    );
    const activity = await database.query(
      `(
         SELECT 'notification'::text AS kind, h.action, n.title, n.notification_type,
                COALESCE(actor.full_name, 'System') AS actor, h.created_at
         FROM notification_history h
         JOIN notifications n ON n.id = h.notification_id
         LEFT JOIN users actor ON actor.id = h.actor_id
         WHERE ($2::boolean = TRUE OR n.user_id = $1)
           AND (n.campaign_id IS NULL OR ($2::boolean = FALSE AND n.user_id = $1))
           AND h.action IN ('created', 'read', 'email_failed', 'email_delivered')
       )
       UNION ALL
       (
         SELECT 'campaign'::text AS kind, a.action, c.title, c.notification_type,
                COALESCE(actor.full_name, 'Administrator') AS actor, a.created_at
         FROM audit_logs a
         JOIN notification_campaigns c ON c.id::text = a.entity_id
         LEFT JOIN users actor ON actor.id = a.actor_id
         WHERE a.entity_type = 'notification_campaign' AND $2::boolean = TRUE
       )
       ORDER BY created_at DESC LIMIT 8`,
      [req.admin.id, canManage],
    );
    return res.json({
      data: rows.rows.map((row) => ({
        ...row,
        id: Number(row.target_id),
        key: `${row.kind}:${row.target_id}`,
        kind: row.kind,
        is_read: Boolean(row.is_read),
        can_edit: Boolean(row.can_edit),
        can_archive: Boolean(row.can_archive),
        is_active: Boolean(row.is_active),
        recipient_count: Number(row.recipient_count || 0),
        read_count: Number(row.read_count || 0),
        unread_count: Number(row.unread_count || 0),
        delivery_attempts: Number(row.delivery_attempts || 0),
      })),
      pagination: { page: filters.page, pageSize: filters.pageSize, total: Number(count.rows[0]?.total || 0) },
      summary: {
        total: Number(summary.rows[0]?.total || 0),
        unread: Number(summary.rows[0]?.unread || 0),
        notificationCount: Number(summary.rows[0]?.notification_count || 0),
        campaignCount: Number(summary.rows[0]?.campaign_count || 0),
        announcements: Number(summary.rows[0]?.announcements || 0),
        systemAlerts: Number(summary.rows[0]?.system_alerts || 0),
      },
      recentActivity: activity.rows,
    });
  }));

  router.post('/notifications/campaigns', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const parsed = createCampaignSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(req, res, 400, 'Provide valid notification details and recipients.', 'ትክክለኛ የማሳወቂያ ዝርዝሮችን እና ተቀባዮችን ያስገቡ።');
    }
    const fields = parsed.data;
    if (!isFutureDateTime(fields.scheduledAt)) {
      return sendError(req, res, 400, 'The scheduled date and time must be in the future.', 'የታቀደው ቀን እና ሰዓት ወደፊት መሆን አለበት።');
    }
    const services = notificationServices(req);
    const emailConfigured = services.emailConfigured || isNotificationEmailConfigured;
    if (fields.channel === 'email' && !emailConfigured()) {
      return sendError(req, res, 503, 'Email notifications are not configured.', 'የኢሜይል ማሳወቂያዎች አልተዋቀሩም።');
    }
    let recipients;
    try {
      recipients = await resolveRecipients(database, fields.recipientType, fields.recipientIds);
    } catch (error) {
      if (error.status) return sendError(req, res, error.status, error.message, error.message);
      throw error;
    }
    if (!recipients.length) {
      return sendError(req, res, 422, 'No active users match this recipient selection.', 'ለዚህ የተቀባይ ምርጫ ንቁ ተጠቃሚዎች አልተገኙም።');
    }
    const recipientIds = recipients.map((recipient) => Number(recipient.id));
    const campaign = await database.inTransaction(async (transaction) => {
      const existing = await transaction.query(
        `SELECT id, title, message, notification_type, recipient_type, recipient_ids,
                delivery_channel, scheduled_at, is_active
         FROM notification_campaigns WHERE idempotency_key = $1 FOR UPDATE`,
        [fields.idempotencyKey],
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        const priorIds = storedRecipientIds(row.recipient_ids);
        const sameSchedule = row.scheduled_at === null
          ? fields.scheduledAt === null
          : fields.scheduledAt !== null
            && new Date(row.scheduled_at).getTime() === new Date(fields.scheduledAt).getTime();
        const sameRequest = row.title === fields.title
          && row.message === fields.message
          && row.notification_type === fields.notificationType
          && row.recipient_type === fields.recipientType
          && row.delivery_channel === fields.channel
          && Boolean(row.is_active) === fields.isActive
          && sameSchedule
          && priorIds.length === recipientIds.length
          && priorIds.every((id, index) => id === recipientIds[index]);
        if (!sameRequest) throw Object.assign(new Error('This request key was already used for different notification details.'), { status: 409 });
        return { id: Number(row.id), existing: true, status: row.status };
      }
      const inserted = await transaction.query(
        `INSERT INTO notification_campaigns
           (title, message, notification_type, recipient_type, recipient_ids,
            delivery_channel, scheduled_at, status, is_active, idempotency_key, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, 'scheduled', $8, $9, $10, $10)
         RETURNING id`,
        [
          fields.title,
          fields.message,
          fields.notificationType,
          fields.recipientType,
          JSON.stringify(recipientIds),
          fields.channel,
          fields.scheduledAt,
          fields.isActive,
          fields.idempotencyKey,
          req.admin.id,
        ],
      );
      const id = Number(inserted.rows[0].id);
      await writeAudit(transaction, req, {
        actorId: req.admin.id,
        action: 'notification_campaign.created',
        entityType: 'notification_campaign',
        entityId: id,
        details: {
          notificationType: fields.notificationType,
          recipientType: fields.recipientType,
          recipientCount: recipientIds.length,
          channel: fields.channel,
          scheduledAt: fields.scheduledAt,
          isActive: fields.isActive,
        },
      });
      return { id, existing: false };
    }).catch((error) => {
      if (error.status) throw error;
      if (error.code === '23505') {
        throw Object.assign(new Error('This notification was already created.'), { status: 409 });
      }
      throw error;
    });
    if (campaign.existing) {
      return res.status(200).json({ data: { id: campaign.id, status: campaign.status, existing: true } });
    }
    return res.status(202).json({
      data: {
        id: campaign.id,
        status: fields.isActive ? 'scheduled' : 'inactive',
        recipientCount: recipientIds.length,
      },
    });
  }));

  router.get('/notifications/campaigns/:id', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return sendError(req, res, 400, 'A valid campaign ID is required.', 'ትክክለኛ የዘመቻ መለያ ያስፈልጋል።');
    const campaignResult = await database.query(
      `SELECT c.id, c.title, c.message, c.notification_type, c.recipient_type,
              c.recipient_ids, c.delivery_channel, c.scheduled_at, c.status,
              c.is_active, c.created_by, c.created_at, c.updated_at,
              creator.full_name AS sender,
              COUNT(n.id)::integer AS delivery_count,
              COUNT(n.id) FILTER (WHERE n.delivery_status = 'delivered')::integer AS delivered_count,
              COUNT(n.id) FILTER (WHERE n.delivery_status = 'failed')::integer AS failed_count,
              COUNT(n.id) FILTER (WHERE n.status = 'read')::integer AS read_count
       FROM notification_campaigns c
       LEFT JOIN users creator ON creator.id = c.created_by
       LEFT JOIN notifications n ON n.campaign_id = c.id
       WHERE c.id = $1 AND c.archived_at IS NULL
       GROUP BY c.id, creator.full_name`,
      [id.data],
    );
    if (!campaignResult.rows[0]) {
      return sendError(req, res, 404, 'Notification campaign not found.', 'የማሳወቂያ ዘመቻው አልተገኘም።');
    }
    const campaign = campaignResult.rows[0];
    const recipientIds = campaign.recipient_type === 'selected' ? storedRecipientIds(campaign.recipient_ids) : [];
    const [recipients, deliveries, history] = await Promise.all([
      recipientIds.length
        ? database.query(
          `SELECT id, full_name, status FROM users WHERE id = ANY($1::bigint[]) ORDER BY full_name NULLS LAST, id`,
          [recipientIds],
        )
        : Promise.resolve({ rows: [] }),
      database.query(
        `SELECT n.id, n.user_id, u.full_name AS recipient_name,
                n.delivery_status, n.status, n.delivery_attempts,
                n.read_at, n.created_at, n.last_delivery_error
         FROM notifications n LEFT JOIN users u ON u.id = n.user_id
         WHERE n.campaign_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 50`,
        [id.data],
      ),
      database.query(
        `SELECT a.id, a.action, a.details, a.created_at, u.full_name AS actor_name
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.entity_type = 'notification_campaign' AND a.entity_id = $1
         ORDER BY a.created_at DESC, a.id DESC LIMIT 50`,
        [String(id.data)],
      ),
    ]);
    return res.json({
      data: {
        ...campaign,
        id: Number(campaign.id),
        created_by: campaign.created_by === null ? null : Number(campaign.created_by),
        recipient_ids: recipientIds,
        recipients: recipients.rows.map((row) => ({
          id: Number(row.id),
          name: row.full_name || 'Unnamed user',
          status: row.status,
        })),
        deliveryHistory: deliveries.rows.map((row) => ({
          ...row,
          id: Number(row.id),
          user_id: row.user_id === null ? null : Number(row.user_id),
        })),
        history: history.rows,
      },
    });
  }));

  router.patch('/notifications/campaigns/:id', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const parsed = campaignFieldsSchema.safeParse(req.body || {});
    if (!id.success) return sendError(req, res, 400, 'A valid campaign ID is required.', 'ትክክለኛ የዘመቻ መለያ ያስፈልጋል።');
    if (!parsed.success) return sendError(req, res, 400, 'Provide valid notification details and recipients.', 'ትክክለኛ የማሳወቂያ ዝርዝሮችን እና ተቀባዮችን ያስገቡ።');
    const fields = parsed.data;
    if (!isFutureDateTime(fields.scheduledAt)) {
      return sendError(req, res, 400, 'The scheduled date and time must be in the future.', 'የታቀደው ቀን እና ሰዓት ወደፊት መሆን አለበት።');
    }
    const emailConfigured = notificationServices(req).emailConfigured || isNotificationEmailConfigured;
    if (fields.channel === 'email' && !emailConfigured()) {
      return sendError(req, res, 503, 'Email notifications are not configured.', 'የኢሜይል ማሳወቂያዎች አልተዋቀሩም።');
    }
    let recipients;
    try {
      recipients = await resolveRecipients(database, fields.recipientType, fields.recipientIds);
    } catch (error) {
      if (error.status) return sendError(req, res, error.status, error.message, error.message);
      throw error;
    }
    if (!recipients.length) {
      return sendError(req, res, 422, 'No active users match this recipient selection.', 'ለዚህ የተቀባይ ምርጫ ንቁ ተጠቃሚዎች አልተገኙም።');
    }
    const recipientIds = recipients.map((recipient) => Number(recipient.id));
    const result = await database.inTransaction(async (transaction) => {
      const current = await transaction.query(
        `SELECT id, title, message, notification_type, recipient_type,
                recipient_ids, delivery_channel, scheduled_at, is_active, status
         FROM notification_campaigns WHERE id = $1 AND archived_at IS NULL FOR UPDATE`,
        [id.data],
      );
      if (!current.rows[0]) throw Object.assign(new Error('Notification campaign not found.'), { status: 404 });
      if (current.rows[0].status !== 'scheduled') {
        throw Object.assign(new Error('Only scheduled notifications can be edited.'), { status: 409 });
      }
      const updated = await transaction.query(
        `UPDATE notification_campaigns
         SET title = $1, message = $2, notification_type = $3, recipient_type = $4,
             recipient_ids = $5::jsonb, delivery_channel = $6, scheduled_at = $7,
             is_active = $8, updated_by = $9
         WHERE id = $10 AND status = 'scheduled'
         RETURNING id`,
        [
          fields.title,
          fields.message,
          fields.notificationType,
          fields.recipientType,
          JSON.stringify(recipientIds),
          fields.channel,
          fields.scheduledAt,
          fields.isActive,
          req.admin.id,
          id.data,
        ],
      );
      await writeAudit(transaction, req, {
        actorId: req.admin.id,
        action: 'notification_campaign.updated',
        entityType: 'notification_campaign',
        entityId: id.data,
        details: {
          notificationType: fields.notificationType,
          recipientType: fields.recipientType,
          recipientCount: recipientIds.length,
          channel: fields.channel,
          scheduledAt: fields.scheduledAt,
          isActive: fields.isActive,
        },
      });
      return updated.rows[0];
    }).catch((error) => {
      if (error.status) throw error;
      throw error;
    });
    if (!result) return sendError(req, res, 409, 'This notification can no longer be edited.', 'ይህ ማሳወቂያ ከእንግዲህ ሊታረም አይችልም።');
    return res.json({ data: { id: id.data, status: fields.isActive ? 'scheduled' : 'inactive' } });
  }));

  router.delete('/notifications/campaigns/:id', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return sendError(req, res, 400, 'A valid campaign ID is required.', 'ትክክለኛ የዘመቻ መለያ ያስፈልጋል።');
    const campaign = await database.inTransaction(async (transaction) => {
      const updated = await transaction.query(
        `UPDATE notification_campaigns
         SET archived_at = CURRENT_TIMESTAMP, status = 'cancelled', is_active = FALSE, updated_by = $1
         WHERE id = $2 AND archived_at IS NULL
         RETURNING id, title`,
        [req.admin.id, id.data],
      );
      if (!updated.rows[0]) return null;
      await writeAudit(transaction, req, {
        actorId: req.admin.id,
        action: 'notification_campaign.archived',
        entityType: 'notification_campaign',
        entityId: id.data,
        details: { title: updated.rows[0].title },
      });
      return updated.rows[0];
    });
    if (!campaign) return sendError(req, res, 404, 'Notification campaign not found.', 'የማሳወቂያ ዘመቻው አልተገኘም።');
    return res.json({ data: { id: id.data, archived: true } });
  }));

  router.post('/notifications/bulk', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const parsed = bulkActionSchema.safeParse(req.body || {});
    if (!parsed.success) return sendError(req, res, 400, 'Select valid notifications for this action.', 'ለዚህ ተግባር ትክክለኛ ማሳወቂያዎችን ይምረጡ።');
    const { action, items } = parsed.data;
    if (action !== 'archive' && items.some((item) => item.kind !== 'notification')) {
      return sendError(req, res, 400, 'Read state can only be changed for notifications in your administrator inbox.', 'የንባብ ሁኔታ ሊቀየር የሚችለው በአስተዳዳሪ መልዕክት ሳጥንዎ ውስጥ ላሉ ማሳወቂያዎች ብቻ ነው።');
    }
    const changed = await database.inTransaction(async (transaction) => {
      let total = 0;
      const notificationIds = [...new Set(items.filter((item) => item.kind === 'notification').map((item) => item.id))];
      const campaignIds = [...new Set(items.filter((item) => item.kind === 'campaign').map((item) => item.id))];
      if (notificationIds.length && action === 'read') {
        const result = await transaction.query(
          `WITH changed AS (
             UPDATE notifications SET status = 'read', read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
             WHERE id = ANY($1::bigint[]) AND user_id = $2 AND archived_at IS NULL AND status <> 'read'
             RETURNING id
           ), logged AS (
             INSERT INTO notification_history (notification_id, actor_id, action)
             SELECT id, $2, 'read' FROM changed RETURNING notification_id
           ) SELECT COUNT(*)::integer AS total FROM changed`,
          [notificationIds, req.admin.id],
        );
        total += Number(result.rows[0]?.total || 0);
      } else if (notificationIds.length && action === 'unread') {
        const result = await transaction.query(
          `WITH changed AS (
             UPDATE notifications
             SET status = CASE WHEN delivery_status = 'delivered' THEN 'sent' ELSE 'queued' END,
                 read_at = NULL
             WHERE id = ANY($1::bigint[]) AND user_id = $2 AND archived_at IS NULL AND status = 'read'
             RETURNING id
           ), logged AS (
             INSERT INTO notification_history (notification_id, actor_id, action)
             SELECT id, $2, 'unread' FROM changed RETURNING notification_id
           ) SELECT COUNT(*)::integer AS total FROM changed`,
          [notificationIds, req.admin.id],
        );
        total += Number(result.rows[0]?.total || 0);
      } else if (notificationIds.length && action === 'archive') {
        const result = await transaction.query(
          `UPDATE notifications SET archived_at = CURRENT_TIMESTAMP
           WHERE id = ANY($1::bigint[]) AND user_id = $2 AND archived_at IS NULL
           RETURNING id`,
          [notificationIds, req.admin.id],
        );
        for (const row of result.rows) {
          await addHistory(transaction, { notificationId: row.id, actorId: req.admin.id, action: 'archived' });
          await writeAudit(transaction, req, {
            actorId: req.admin.id,
            action: 'notification.archived',
            entityId: row.id,
            details: { source: 'bulk_action' },
          });
        }
        total += result.rowCount;
      }
      if (campaignIds.length && action === 'archive') {
        const result = await transaction.query(
          `UPDATE notification_campaigns
           SET archived_at = CURRENT_TIMESTAMP, status = 'cancelled', is_active = FALSE, updated_by = $1
           WHERE id = ANY($2::bigint[]) AND archived_at IS NULL
           RETURNING id, title`,
          [req.admin.id, campaignIds],
        );
        for (const row of result.rows) {
          await writeAudit(transaction, req, {
            actorId: req.admin.id,
            action: 'notification_campaign.archived',
            entityType: 'notification_campaign',
            entityId: row.id,
            details: { title: row.title, source: 'bulk_action' },
          });
        }
        total += result.rowCount;
      }
      return total;
    });
    return res.json({ data: { action, changed } });
  }));

  router.post('/notifications/:id/unread', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return sendError(req, res, 400, 'A valid notification ID is required.', 'ትክክለኛ የማሳወቂያ መለያ ያስፈልጋል።');
    const changed = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE notifications
         SET status = CASE WHEN delivery_status = 'delivered' THEN 'sent' ELSE 'queued' END,
             read_at = NULL
         WHERE id = $1 AND user_id = $2 AND archived_at IS NULL AND status = 'read'
         RETURNING id`,
        [id.data, req.admin.id],
      );
      if (result.rowCount) await addHistory(transaction, { notificationId: id.data, actorId: req.admin.id, action: 'unread' });
      return result.rowCount > 0;
    });
    if (!changed) return sendError(req, res, 404, 'Unread notification not found.', 'ያልተነበበ ማሳወቂያ አልተገኘም።');
    return res.json({ data: { id: id.data, read: false } });
  }));

  router.delete('/notifications/:id', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return sendError(req, res, 400, 'A valid notification ID is required.', 'ትክክለኛ የማሳወቂያ መለያ ያስፈልጋል።');
    const archived = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE notifications SET archived_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND user_id = $2 AND archived_at IS NULL
         RETURNING id, title`,
        [id.data, req.admin.id],
      );
      if (!result.rows[0]) return false;
      await addHistory(transaction, { notificationId: id.data, actorId: req.admin.id, action: 'archived' });
      await writeAudit(transaction, req, {
        actorId: req.admin.id,
        action: 'notification.archived',
        entityId: id.data,
        details: { title: result.rows[0].title },
      });
      return true;
    });
    if (!archived) return sendError(req, res, 404, 'Notification not found.', 'ማሳወቂያው አልተገኘም።');
    return res.json({ data: { id: id.data, archived: true } });
  }));

  router.get('/notifications', requirePermission('notifications.view'), asyncHandler(async (req, res) => {
    const parsed = pageSchema.safeParse(req.query);
    if (!parsed.success) {
      return sendError(req, res, 400, 'Notification filters are invalid.', 'የማሳወቂያ ማጣሪያዎች ትክክል አይደሉም።');
    }
    const { page, pageSize, q, type, read, dateFrom, dateTo, sortBy, sortDirection } = parsed.data;
    if ((dateFrom && !validDate(dateFrom)) || (dateTo && !validDate(dateTo))) {
      return sendError(req, res, 400, 'Enter a valid notification date.', 'ትክክለኛ የማሳወቂያ ቀን ያስገቡ።');
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return sendError(req, res, 400, 'The start date must be on or before the end date.', 'የመጀመሪያው ቀን ከመጨረሻው ቀን በፊት ወይም እኩል መሆን አለበት።');
    }

    const values = [req.admin.id];
    const conditions = ['n.user_id = $1', 'n.archived_at IS NULL'];
    if (q) {
      values.push(`%${q}%`, `%${q}%`);
      conditions.push(`(n.title ILIKE $${values.length - 1} OR n.message ILIKE $${values.length})`);
    }
    if (type) {
      values.push(type);
      conditions.push(`n.notification_type = $${values.length}`);
    }
    if (read !== undefined) conditions.push(read === 'true' ? "n.status = 'read'" : "n.status <> 'read'");
    if (dateFrom) {
      values.push(dateFrom);
      conditions.push(`n.created_at >= ($${values.length}::date::timestamp AT TIME ZONE 'UTC')`);
    }
    if (dateTo) {
      values.push(dateTo);
      conditions.push(`n.created_at < (($${values.length}::date + INTERVAL '1 day')::timestamp AT TIME ZONE 'UTC')`);
    }
    const where = conditions.join(' AND ');
    const count = await database.query(
      `SELECT COUNT(*)::integer AS total FROM notifications n WHERE ${where}`,
      values,
    );
    const unread = await database.query(
      "SELECT COUNT(*)::integer AS unread FROM notifications WHERE user_id = $1 AND archived_at IS NULL AND status <> 'read'",
      [req.admin.id],
    );
    const pageValues = [...values, pageSize, (page - 1) * pageSize];
    const rows = await database.query(
      `SELECT n.id, n.title, n.message, n.notification_type, n.related_entity_type, n.related_entity_id,
              n.status, n.read_at, n.delivery_channel, n.delivery_status, n.delivery_attempts,
              n.last_delivery_error, n.created_at
       FROM notifications n WHERE ${where}
       ORDER BY n.${sortBy} ${sortDirection.toUpperCase()}, n.id DESC
       LIMIT $${pageValues.length - 1} OFFSET $${pageValues.length}`,
      pageValues,
    );
    return res.json({
      data: rows.rows.map((row) => ({
        ...row,
        id: Number(row.id),
        read: row.status === 'read',
        relatedUrl: relatedUrl(row.related_entity_type, row.related_entity_id),
      })),
      pagination: { page, pageSize, total: Number(count.rows[0]?.total || 0) },
      unreadCount: Number(unread.rows[0]?.unread || 0),
    });
  }));

  router.post('/notifications/:id/read', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      return sendError(req, res, 400, 'A valid notification ID is required.', 'ትክክለኛ የማሳወቂያ መለያ ያስፈልጋል።');
    }
    const result = await database.inTransaction(async (transaction) => {
      const changed = await transaction.query(
        `UPDATE notifications
         SET status = 'read', read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND user_id = $2 AND archived_at IS NULL AND status <> 'read'
         RETURNING id`,
        [id.data, req.admin.id],
      );
      if (changed.rowCount) {
        await addHistory(transaction, { notificationId: id.data, actorId: req.admin.id, action: 'read' });
        return { changed: true };
      }
      const owned = await transaction.query(
        'SELECT id FROM notifications WHERE id = $1 AND user_id = $2 AND archived_at IS NULL',
        [id.data, req.admin.id],
      );
      return owned.rowCount ? { changed: false } : { notFound: true };
    });
    if (result.notFound) {
      return sendError(req, res, 404, 'Notification not found.', 'ማሳወቂያው አልተገኘም።');
    }
    return res.json({ data: { id: id.data, read: true, changed: result.changed } });
  }));

  router.post('/notifications/read-all', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const changed = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `WITH changed AS (
           UPDATE notifications
           SET status = 'read', read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
           WHERE user_id = $1 AND archived_at IS NULL AND status <> 'read'
           RETURNING id
         ), logged AS (
           INSERT INTO notification_history (notification_id, actor_id, action)
           SELECT id, $1, 'read' FROM changed
           RETURNING notification_id
         )
         SELECT COUNT(*)::integer AS changed FROM changed`,
        [req.admin.id],
      );
      return Number(result.rows[0]?.changed || 0);
    });
    return res.json({ data: { changed } });
  }));

  router.get('/notifications/:id/history', requirePermission('notifications.view'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      return sendError(req, res, 400, 'A valid notification ID is required.', 'ትክክለኛ የማሳወቂያ መለያ ያስፈልጋል።');
    }
    const canManage = hasPermission(req.user?.permissions || [], 'notifications.manage');
    const owned = canManage
      ? await database.query('SELECT id FROM notifications WHERE id = $1 AND archived_at IS NULL', [id.data])
      : await database.query(
        'SELECT id FROM notifications WHERE id = $1 AND user_id = $2 AND archived_at IS NULL',
        [id.data, req.admin.id],
      );
    if (!owned.rowCount) {
      return sendError(req, res, 404, 'Notification not found.', 'ማሳወቂያው አልተገኘም።');
    }
    const history = await database.query(
      `SELECT h.id, h.actor_id, u.full_name AS actor_name, h.action, h.details, h.created_at
       FROM notification_history h LEFT JOIN users u ON u.id = h.actor_id
       WHERE h.notification_id = $1 ORDER BY h.created_at DESC, h.id DESC`,
      [id.data],
    );
    return res.json({ data: history.rows.map((row) => ({
      ...row,
      id: Number(row.id),
      actor_id: row.actor_id === null ? null : Number(row.actor_id),
    })) });
  }));

  router.post('/notifications/announcements', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const parsed = announcementSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return sendError(req, res, 400,
        'Provide a valid announcement title, message, channel, and idempotency key.',
        'ትክክለኛ የማስታወቂያ ርዕስ፣ መልዕክት፣ ቻናል እና የድግግሞሽ መከላከያ ቁልፍ ያስገቡ።');
    }
    const services = notificationServices(req);
    const emailConfigured = services.emailConfigured || isNotificationEmailConfigured;
    if (parsed.data.channel === 'email' && !emailConfigured()) {
      return sendError(req, res, 503, 'Email notifications are not configured.', 'የኢሜይል ማሳወቂያዎች አልተዋቀሩም።');
    }

    const announcement = await database.inTransaction(async (transaction) => {
      const idempotencyPrefix = `announcement:${parsed.data.idempotencyKey}:`;
      await transaction.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`admin-announcement:${parsed.data.idempotencyKey}`],
      );
      const existing = await transaction.query(
        `SELECT n.id, n.user_id AS recipient_id, n.title, n.message, n.delivery_channel,
                n.delivery_status, u.email
         FROM notifications n LEFT JOIN users u ON u.id = n.user_id
         WHERE LEFT(n.idempotency_key, CHAR_LENGTH($1)) = $1
         ORDER BY n.id`,
        [idempotencyPrefix],
      );
      if (existing.rowCount) {
        const payloadMatches = existing.rows.every((row) => (
          row.title === parsed.data.title
          && row.message === parsed.data.message
          && row.delivery_channel === parsed.data.channel
        ));
        if (!payloadMatches) return { conflict: true };
        return {
          recipients: existing.rows.map((row) => ({
            id: Number(row.id),
            recipientId: row.recipient_id === null ? null : Number(row.recipient_id),
            email: row.email,
            alreadyExists: true,
            deliveryStatus: row.delivery_status || 'pending',
          })),
        };
      }

      const admins = await transaction.query(
        `SELECT DISTINCT u.id, u.email
         FROM users u JOIN user_roles ur ON ur.user_id = u.id
         JOIN roles r ON r.id = ur.role_id
         WHERE u.status = 'active' AND r.is_admin = TRUE AND r.is_active = TRUE
         ORDER BY u.id`,
      );
      const created = [];
      for (const recipient of admins.rows) {
        const key = `announcement:${parsed.data.idempotencyKey}:${recipient.id}`;
        const insert = await transaction.query(
          `INSERT INTO notifications
             (user_id, title, message, notification_type, idempotency_key, delivery_channel, delivery_status)
           VALUES ($1, $2, $3, 'announcement', $4, $5, $6)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING id`,
          [recipient.id, parsed.data.title, parsed.data.message, key, parsed.data.channel,
            parsed.data.channel === 'in_app' ? 'delivered' : 'pending'],
        );
        if (insert.rowCount) {
          const notificationId = insert.rows[0].id;
          await addHistory(transaction, {
            notificationId,
            actorId: req.admin.id,
            action: 'created',
            details: { source: 'announcement', channel: parsed.data.channel },
          });
          await writeAudit(transaction, req, {
            actorId: req.admin.id,
            action: 'notification.announcement_created',
            entityId: notificationId,
            details: { channel: parsed.data.channel, recipientId: Number(recipient.id) },
          });
          created.push({ id: Number(notificationId), recipientId: Number(recipient.id), email: recipient.email });
          continue;
        }
        const existing = await transaction.query(
          'SELECT id, delivery_status FROM notifications WHERE idempotency_key = $1 AND user_id = $2',
          [key, recipient.id],
        );
        if (!existing.rowCount) throw new Error('Notification idempotency record could not be resolved.');
        created.push({
          id: Number(existing.rows[0].id),
          recipientId: Number(recipient.id),
          email: recipient.email,
          alreadyExists: true,
          deliveryStatus: existing.rows[0].delivery_status || 'pending',
        });
      }
      return { recipients: created };
    });
    if (announcement.conflict) {
      return sendError(
        req,
        res,
        409,
        'This idempotency key was already used for a different announcement.',
        'ይህ የድግግሞሽ መከላከያ ቁልፍ ለተለየ ማስታወቂያ አስቀድሞ ተጠቅሟል።',
      );
    }

    const outcomes = [];
    for (const notification of announcement.recipients) {
      if (notification.alreadyExists) {
        outcomes.push({ id: notification.id, deliveryStatus: notification.deliveryStatus, alreadyExists: true });
        continue;
      }
      if (parsed.data.channel === 'in_app') {
        outcomes.push({ id: notification.id, deliveryStatus: 'delivered' });
        continue;
      }
      let delivery;
      try {
        const sender = services.emailSender || sendNotificationEmail;
        delivery = await sender({ email: notification.email, title: parsed.data.title, message: parsed.data.message });
      } catch (error) {
        const safeError = safeDeliveryError(error);
        await database.inTransaction(async (transaction) => {
          const update = await transaction.query(
            `UPDATE notifications
             SET delivery_status = 'failed', status = 'failed', delivery_attempts = delivery_attempts + 1,
                 last_delivery_error = $1
             WHERE id = $2 AND user_id = $3 AND delivery_status = 'pending'
             RETURNING id`,
            [safeError, notification.id, notification.recipientId],
          );
          if (update.rowCount) {
            await addHistory(transaction, {
              notificationId: notification.id,
              actorId: req.admin.id,
              action: 'email_failed',
              details: { error: safeError },
            });
          }
        });
        outcomes.push({ id: notification.id, deliveryStatus: 'failed' });
        continue;
      }
      await database.inTransaction(async (transaction) => {
        const update = await transaction.query(
          `UPDATE notifications
           SET delivery_status = 'delivered', status = 'sent', delivery_attempts = delivery_attempts + 1,
               last_delivery_error = NULL
           WHERE id = $1 AND user_id = $2 AND delivery_status = 'pending'
           RETURNING id`,
          [notification.id, notification.recipientId],
        );
        if (update.rowCount) {
          await addHistory(transaction, {
            notificationId: notification.id,
            actorId: req.admin.id,
            action: 'email_delivered',
            details: { providerMessageId: delivery?.messageId || null },
          });
        }
      });
      outcomes.push({ id: notification.id, deliveryStatus: 'delivered' });
    }
    const newlyCreated = outcomes.filter((outcome) => !outcome.alreadyExists).length;
    return res.status(newlyCreated ? 201 : 200).json({
      data: { created: newlyCreated, idempotencyKey: parsed.data.idempotencyKey, deliveries: outcomes },
    });
  }));

  router.post('/notifications/:id/retry', requirePermission('notifications.manage'), asyncHandler(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      return sendError(req, res, 400, 'A valid notification ID is required.', 'ትክክለኛ የማሳወቂያ መለያ ያስፈልጋል።');
    }
    const services = notificationServices(req);
    const emailConfigured = services.emailConfigured || isNotificationEmailConfigured;
    if (!emailConfigured()) {
      return sendError(req, res, 503, 'Email notifications are not configured.', 'የኢሜይል ማሳወቂያዎች አልተዋቀሩም።');
    }

    const claim = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `SELECT n.id, n.title, n.message, n.delivery_status, n.delivery_channel, u.email
         FROM notifications n JOIN users u ON u.id = n.user_id
         WHERE n.id = $1 AND n.user_id = $2 FOR UPDATE OF n`,
        [id.data, req.admin.id],
      );
      const notification = result.rows[0];
      if (!notification) return { notFound: true };
      if (notification.delivery_channel !== 'email' || notification.delivery_status !== 'failed') {
        return { conflict: true };
      }
      const updated = await transaction.query(
        `UPDATE notifications SET delivery_status = 'pending'
         WHERE id = $1 AND user_id = $2 AND delivery_channel = 'email' AND delivery_status = 'failed'
         RETURNING id`,
        [id.data, req.admin.id],
      );
      if (!updated.rowCount) return { conflict: true };
      await addHistory(transaction, {
        notificationId: id.data,
        actorId: req.admin.id,
        action: 'email_retry_started',
        details: { retry: true },
      });
      return { notification };
    });
    if (claim.notFound) return sendError(req, res, 404, 'Notification not found.', 'ማሳወቂያው አልተገኘም።');
    if (claim.conflict) {
      return sendError(req, res, 409, 'Only failed email deliveries can be retried.', 'የተሳኩ ያልሆኑ የኢሜይል ማድረሻዎች ብቻ እንደገና ሊሞከሩ ይችላሉ።');
    }

    const notification = claim.notification;
    let delivery;
    try {
      const sender = services.emailSender || sendNotificationEmail;
      delivery = await sender({ email: notification.email, title: notification.title, message: notification.message });
    } catch (error) {
      const safeError = safeDeliveryError(error);
      await database.inTransaction(async (transaction) => {
        const update = await transaction.query(
          `UPDATE notifications
           SET delivery_status = 'failed', status = 'failed',
               delivery_attempts = delivery_attempts + 1, last_delivery_error = $1
           WHERE id = $2 AND user_id = $3 AND delivery_status = 'pending'
           RETURNING id`,
          [safeError, id.data, req.admin.id],
        );
        if (update.rowCount) {
          await addHistory(transaction, {
            notificationId: id.data,
            actorId: req.admin.id,
            action: 'email_failed',
            details: { error: safeError, retry: true },
          });
        }
      });
      return sendError(req, res, 502,
        'The email provider did not confirm delivery. The notification remains eligible for retry.',
        'የኢሜይል አቅራቢው መድረሱን አላረጋገጠም። ማሳወቂያው እንደገና ሊሞከር ይችላል።');
    }
    const updated = await database.inTransaction(async (transaction) => {
      const result = await transaction.query(
        `UPDATE notifications
         SET delivery_status = 'delivered', status = 'sent', delivery_attempts = delivery_attempts + 1,
             last_delivery_error = NULL
         WHERE id = $1 AND user_id = $2 AND delivery_status = 'pending'
         RETURNING id`,
        [id.data, req.admin.id],
      );
      if (!result.rowCount) return false;
      await addHistory(transaction, {
        notificationId: id.data,
        actorId: req.admin.id,
        action: 'email_delivered',
        details: { providerMessageId: delivery?.messageId || null, retry: true },
      });
      await writeAudit(transaction, req, {
        actorId: req.admin.id,
        action: 'notification.delivery_retried',
        entityId: id.data,
        details: { result: 'delivered' },
      });
      return true;
    });
    if (!updated) {
      return sendError(req, res, 409, 'This email delivery is no longer eligible for retry.', 'ይህ የኢሜይል ማድረሻ እንደገና ለመሞከር ብቁ አይደለም።');
    }
    return res.json({ data: { id: id.data, deliveryStatus: 'delivered' } });
  }));

  return router;
}