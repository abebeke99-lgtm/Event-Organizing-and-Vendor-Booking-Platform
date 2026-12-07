import { createHash } from 'node:crypto';
import { getIntegrationStatuses } from './integrationRegistry.js';
import { sendNotificationEmail } from './notificationService.js';

const SETTINGS_CACHE_TTL_MS = 1000;
const EMAIL_RECIPIENT_LIMIT_PER_WINDOW = 30;
const EMAIL_RECIPIENT_WINDOW_MINUTES = 10;
const EMAIL_MAX_ATTEMPTS = 3;
const EMAIL_RETRY_DELAYS_MS = [60_000, 300_000];
const DELIVERY_LOG_RETENTION_DAYS = 90;

export const ADMIN_NOTIFICATION_EVENTS = Object.freeze({
  'registration.created': Object.freeze({
    title: 'New registrations',
    description: 'A new user account was registered.',
    notificationType: 'user_registration',
    relatedType: 'user',
    severity: 'Info',
    legacySettingKey: 'notify_admin_user_registrations',
  }),
  'complaint.created': Object.freeze({
    title: 'New customer complaints',
    description: 'A customer complaint needs administrator review.',
    notificationType: 'complaint',
    relatedType: 'complaint',
    severity: 'Important',
    legacySettingKey: 'notify_admin_complaints',
  }),
  'complaint.reply_added': Object.freeze({
    title: 'Customer complaint replies',
    description: 'A customer replied to a complaint.',
    notificationType: 'complaint',
    relatedType: 'complaint',
    severity: 'Info',
    legacySettingKey: 'notify_admin_complaints',
  }),
  'review.reported': Object.freeze({
    title: 'Vendor-reported reviews',
    description: 'A vendor reported a review for administrator attention.',
    notificationType: 'review',
    relatedType: 'review',
    severity: 'Important',
    legacySettingKey: null,
  }),
});

const settingsCache = new Map();

export function getDefaultNotificationEventSetting(eventKey) {
  const event = ADMIN_NOTIFICATION_EVENTS[eventKey];
  if (!event) throw new TypeError('The notification event is not supported.');
  return {
    eventKey,
    inAppEnabled: true,
    emailEnabled: false,
    recipientMode: 'all_admins',
    recipientAdminIds: [],
    recipientEmails: [],
    groupWindowMinutes: 5,
    version: 1,
  };
}

function mapSettingsRow(row, eventKey) {
  if (!row) return getDefaultNotificationEventSetting(eventKey);
  return {
    eventKey,
    inAppEnabled: Boolean(row.in_app_enabled),
    emailEnabled: Boolean(row.email_enabled),
    recipientMode: row.recipient_mode,
    recipientAdminIds: (row.recipient_admin_ids || []).map(String),
    recipientEmails: row.recipient_emails || [],
    groupWindowMinutes: Number(row.group_window_minutes),
    version: Number(row.version),
  };
}

export async function getNotificationEventSetting(executor, eventKey, { bypassCache = false } = {}) {
  const event = ADMIN_NOTIFICATION_EVENTS[eventKey];
  if (!event) throw new TypeError('The notification event is not supported.');
  const now = Date.now();
  const cached = settingsCache.get(eventKey);
  if (!bypassCache && cached && now - cached.loadedAt < SETTINGS_CACHE_TTL_MS) {
    return cached.value;
  }
  const result = await executor.query(
    `SELECT event_key, in_app_enabled, email_enabled, recipient_mode,
            recipient_admin_ids, recipient_emails, group_window_minutes, version
     FROM notification_event_settings WHERE event_key = $1`,
    [eventKey],
  );
  const value = mapSettingsRow(result.rows[0], eventKey);
  settingsCache.set(eventKey, { value, loadedAt: now });
  return value;
}

export function invalidateNotificationSettingsCache(eventKey) {
  if (eventKey) settingsCache.delete(eventKey);
  else settingsCache.clear();
}

export function isAdminNotificationEmailConfigured(environment = process.env) {
  return Boolean(getIntegrationStatuses({ environment }).find(({ id }) => id === 'email')?.configured);
}

function recipientReference(value) {
  return createHash('sha256').update(String(value).trim().toLowerCase()).digest('hex');
}

function notificationText(eventKey, count) {
  const event = ADMIN_NOTIFICATION_EVENTS[eventKey];
  const title = count > 1 ? `${count} ${event.title.toLowerCase()}` : event.title;
  const message = count > 1
    ? `${count} related events need administrator attention.`
    : event.description;
  return { title, message };
}

async function createInAppNotification(executor, {
  eventKey,
  entityId,
  relatedEntityId,
  recipientAdminId,
  actorId,
  groupingEnabled,
  groupWindowMinutes,
}) {
  const event = ADMIN_NOTIFICATION_EVENTS[eventKey];
  const groupWindow = groupingEnabled ? groupWindowMinutes : 0;
  const bucket = groupWindow > 0
    ? Math.floor(Date.now() / (groupWindow * 60_000))
    : null;
  const idempotencyKey = groupWindow > 0
    ? `admin-group:${eventKey}:${recipientAdminId}:${bucket}`
    : `admin-event:${eventKey}:${entityId}:${recipientAdminId}`;

  if (groupWindow > 0) {
    await executor.query(
      'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
      [`admin-notification:${eventKey}:${recipientAdminId}:${bucket}`],
    );
  }

  const initialText = notificationText(eventKey, 1);
  const inserted = await executor.query(
    `INSERT INTO notifications
       (user_id, title, message, notification_type, related_entity_type, related_entity_id,
        idempotency_key, delivery_channel, delivery_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'in_app', 'delivered')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [
      recipientAdminId,
      initialText.title,
      initialText.message,
      event.notificationType,
      event.relatedType,
      relatedEntityId,
      idempotencyKey,
    ],
  );
  let notificationId = inserted.rows[0]?.id;
  if (!notificationId) {
    const existing = await executor.query(
      'SELECT id FROM notifications WHERE idempotency_key = $1',
      [idempotencyKey],
    );
    notificationId = existing.rows[0]?.id;
  }
  if (!notificationId) throw new Error('The in-app notification could not be persisted.');

  await executor.query(
    `INSERT INTO notification_event_items
       (notification_id, event_key, entity_id, recipient_admin_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_key, entity_id, recipient_admin_id) DO NOTHING`,
    [notificationId, eventKey, entityId, recipientAdminId],
  );
  const countResult = await executor.query(
    `SELECT COUNT(*)::integer AS total
     FROM notification_event_items
     WHERE notification_id = $1 AND recipient_admin_id = $2`,
    [notificationId, recipientAdminId],
  );
  const text = notificationText(eventKey, Number(countResult.rows[0]?.total || 1));
  await executor.query(
    'UPDATE notifications SET title = $1, message = $2 WHERE id = $3',
    [text.title, text.message, notificationId],
  );
  await executor.query(
    `INSERT INTO notification_history (notification_id, actor_id, action, details)
     VALUES ($1, $2, 'created', $3::jsonb)`,
    [notificationId, actorId, JSON.stringify({ eventKey, entityId, channel: 'in_app' })],
  );
  await executor.query(
    `INSERT INTO notification_delivery_log
       (notification_id, event_key, entity_id, channel, recipient_ref, status, attempts)
     VALUES ($1, $2, $3, 'in_app', $4, 'delivered', 1)
     ON CONFLICT (event_key, entity_id, channel, recipient_ref) DO NOTHING`,
    [notificationId, eventKey, entityId, `admin:${recipientAdminId}`],
  );
}

async function queueEmail(executor, {
  eventKey,
  entityId,
  recipientEmail,
  emailConfigured,
}) {
  const normalizedEmail = String(recipientEmail || '').trim().toLowerCase();
  const recipientRef = recipientReference(normalizedEmail);
  const status = emailConfigured ? 'pending' : 'skipped_not_configured';

  if (emailConfigured) {
    const recent = await executor.query(
      `SELECT COUNT(*)::integer AS total
       FROM notification_delivery_log
       WHERE recipient_ref = $1
         AND channel = 'email'
         AND created_at >= NOW() - ($2::integer * INTERVAL '1 minute')
         AND status IN ('pending', 'sent')`,
      [recipientRef, EMAIL_RECIPIENT_WINDOW_MINUTES],
    );
    if (Number(recent.rows[0]?.total || 0) >= EMAIL_RECIPIENT_LIMIT_PER_WINDOW) {
      await executor.query(
        `INSERT INTO notification_delivery_log
           (event_key, entity_id, channel, recipient_ref, status, error_category)
         VALUES ($1, $2, 'email', $3, 'failed', 'rate_limited')
         ON CONFLICT (event_key, entity_id, channel, recipient_ref) DO NOTHING`,
        [eventKey, entityId, recipientRef],
      );
      return;
    }
  }

  const logged = await executor.query(
    `INSERT INTO notification_delivery_log
       (event_key, entity_id, channel, recipient_ref, status, next_attempt_at, error_category)
     VALUES ($1, $2, 'email', $3, $4, CASE WHEN $4 = 'pending' THEN NOW() END,
             CASE WHEN $4 = 'skipped_not_configured' THEN 'integration_not_configured' END)
     ON CONFLICT (event_key, entity_id, channel, recipient_ref) DO NOTHING
     RETURNING id`,
    [eventKey, entityId, recipientRef, status],
  );
  const deliveryLogId = logged.rows[0]?.id;
  if (!deliveryLogId || !emailConfigured) return;
  await executor.query(
    `INSERT INTO notification_email_queue (delivery_log_id, recipient_email)
     VALUES ($1, $2)
     ON CONFLICT (delivery_log_id) DO NOTHING`,
    [deliveryLogId, normalizedEmail],
  );
}

export async function notifyAdminEvent(executor, eventKey, {
  entityId,
  relatedEntityId = entityId,
  actorId = null,
} = {}, { environment = process.env } = {}) {
  const event = ADMIN_NOTIFICATION_EVENTS[eventKey];
  if (!event) throw new TypeError('The notification event is not supported.');
  if (entityId === undefined || entityId === null || String(entityId).trim() === '') {
    throw new TypeError('A notification event entity ID is required.');
  }
  const normalizedEntityId = String(entityId).trim().slice(0, 120);
  const normalizedRelatedEntityId = String(relatedEntityId).trim().slice(0, 120);
  const dedupe = await executor.query(
    `INSERT INTO notification_event_dedupe (event_key, entity_id)
     VALUES ($1, $2)
     ON CONFLICT (event_key, entity_id) DO NOTHING
     RETURNING event_key`,
    [eventKey, normalizedEntityId],
  );
  if (!dedupe.rows.length) return { created: false, inApp: 0, emailQueued: 0 };

  const settings = await getNotificationEventSetting(executor, eventKey);
  const preferencesResult = await executor.query(
    `SELECT grouping_enabled FROM notification_delivery_preferences WHERE id = 1`,
  );
  const groupingEnabled = preferencesResult.rows[0]?.grouping_enabled !== false;
  const emailConfigured = isAdminNotificationEmailConfigured(environment);
  const adminResult = await executor.query(
    `SELECT DISTINCT u.id, u.email
     FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE u.status = 'active'
       AND r.is_active = TRUE
       AND (r.is_admin = TRUE OR r.is_super_admin = TRUE
         OR LOWER(TRIM(r.name)) IN ('admin', 'administrator', 'super administrator', 'super_admin', 'super-admin'))
     ORDER BY u.id`,
  );
  const activeAdmins = adminResult.rows.filter((admin) => String(admin.id) !== String(actorId));
  const selectedIds = new Set(settings.recipientAdminIds.map(String));
  const selectedAdmins = settings.recipientMode === 'selected_admins'
    ? activeAdmins.filter((admin) => selectedIds.has(String(admin.id)))
    : activeAdmins;

  let inAppCount = 0;
  if (settings.inAppEnabled && settings.recipientMode !== 'custom_emails') {
    for (const admin of selectedAdmins) {
      await createInAppNotification(executor, {
        eventKey,
        entityId: normalizedEntityId,
        relatedEntityId: normalizedRelatedEntityId,
        recipientAdminId: admin.id,
        actorId,
        groupingEnabled,
        groupWindowMinutes: settings.groupWindowMinutes,
      });
      inAppCount += 1;
    }
  }

  let emailQueued = 0;
  if (settings.emailEnabled) {
    const addresses = settings.recipientMode === 'custom_emails'
      ? settings.recipientEmails
      : selectedAdmins.map(({ email }) => email).filter(Boolean);
    for (const email of new Set(addresses.map((value) => String(value).trim().toLowerCase()))) {
      await queueEmail(executor, {
        eventKey,
        entityId: normalizedEntityId,
        recipientEmail: email,
        emailConfigured,
      });
      if (emailConfigured) emailQueued += 1;
    }
  }
  return { created: true, inApp: inAppCount, emailQueued };
}

function localDateTime(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return {
    ...values,
    date: `${values.year}-${values.month}-${values.day}`,
  };
}

function safeEmailErrorCategory(error) {
  const code = String(error?.code || error?.name || '').toLowerCase();
  if (/auth|credential|unauthorized|forbidden/.test(code)) return 'authentication_failed';
  if (/timeout|abort/.test(code)) return 'timeout';
  if (/enotfound|econn|network|unavailable/.test(code)) return 'connection_failed';
  return 'delivery_failed';
}

function emailContent(rows) {
  const counts = new Map();
  for (const row of rows) {
    const event = ADMIN_NOTIFICATION_EVENTS[row.event_key];
    if (!event) continue;
    const current = counts.get(row.event_key) || { title: event.title, count: 0, ids: [] };
    current.count += 1;
    if (current.ids.length < 20) current.ids.push(String(row.entity_id));
    counts.set(row.event_key, current);
  }
  const message = [...counts.values()]
    .map(({ title, count, ids }) => (
      `${title}: ${count} event${count === 1 ? '' : 's'} (${ids.map((id) => `#${id}`).join(', ')}).`
    ))
    .join('\n');
  return {
    title: counts.size > 1 ? 'EventHub administrator digest' : 'EventHub administrator notification',
    message: `${message}\n\nSign in to review: /admin/notifications`,
  };
}

async function markQueueRows(database, rows, {
  queueStatus,
  logStatus,
  errorCategory = null,
  retryAt = null,
}) {
  const ids = rows.map(({ queue_id }) => Number(queue_id));
  const logIds = rows.map(({ delivery_log_id }) => Number(delivery_log_id));
  await database.inTransaction(async (transaction) => {
    await transaction.query(
      `UPDATE notification_email_queue
       SET status = $1, attempts = LEAST(3, attempts + 1),
           next_attempt_at = COALESCE($2::timestamptz, next_attempt_at),
           updated_at = NOW()
       WHERE id = ANY($3::bigint[])`,
      [queueStatus, retryAt, ids],
    );
    await transaction.query(
      `UPDATE notification_delivery_log
       SET status = $1, attempts = LEAST(3, attempts + 1),
           error_category = $2, next_attempt_at = COALESCE($3::timestamptz, next_attempt_at),
           updated_at = NOW()
       WHERE id = ANY($4::bigint[])`,
      [logStatus, errorCategory, retryAt, logIds],
    );
  });
}

export async function processAdminNotificationEmailQueue({
  database,
  emailSender = sendNotificationEmail,
  environment = process.env,
  logger = console,
  now = new Date(),
}) {
  const emailConfigured = isAdminNotificationEmailConfigured(environment);
  if (!emailConfigured) {
    const skipped = await database.query(
      `UPDATE notification_delivery_log log
       SET status = 'skipped_not_configured', error_category = 'integration_not_configured',
           updated_at = NOW()
       FROM notification_email_queue queue
       WHERE queue.delivery_log_id = log.id
         AND queue.status IN ('pending', 'processing')
       RETURNING queue.id`,
    );
    if (skipped.rows.length) {
      await database.query(
        `UPDATE notification_email_queue
         SET status = 'skipped_not_configured', updated_at = NOW()
         WHERE status IN ('pending', 'processing')`,
      );
    }
    return 0;
  }

  await database.query(
    `UPDATE notification_email_queue
     SET status = 'pending', next_attempt_at = NOW(), updated_at = NOW()
     WHERE status = 'processing' AND updated_at < NOW() - INTERVAL '5 minutes'`,
  );
  const [preferences, timezoneResult] = await Promise.all([
    database.query(
      'SELECT digest_time FROM notification_delivery_preferences WHERE id = 1',
    ),
    database.query(
      `SELECT setting_value FROM system_settings WHERE setting_key = 'report_timezone'`,
    ),
  ]);
  const digestTime = preferences.rows[0]?.digest_time
    ? String(preferences.rows[0].digest_time).slice(0, 5)
    : null;
  const timeZone = timezoneResult.rows[0]?.setting_value || 'UTC';
  const localNow = localDateTime(now, timeZone);
  if (digestTime && `${localNow.hour}:${localNow.minute}` < digestTime) return 0;

  const due = await database.inTransaction(async (transaction) => {
    const selected = await transaction.query(
      `SELECT queue.id AS queue_id, queue.delivery_log_id, queue.recipient_email,
              log.recipient_ref, log.event_key, log.entity_id, log.attempts
       FROM notification_email_queue queue
       JOIN notification_delivery_log log ON log.id = queue.delivery_log_id
       WHERE queue.status = 'pending' AND queue.next_attempt_at <= NOW()
       ORDER BY queue.id
       LIMIT 300
       FOR UPDATE OF queue SKIP LOCKED`,
    );
    if (!selected.rows.length) return [];
    await transaction.query(
      `UPDATE notification_email_queue
       SET status = 'processing', updated_at = NOW()
       WHERE id = ANY($1::bigint[])`,
      [selected.rows.map(({ queue_id }) => Number(queue_id))],
    );
    return selected.rows;
  });
  if (!due.length) return 0;

  const batches = digestTime
    ? [...due.reduce((groups, row) => {
      const current = groups.get(row.recipient_ref) || [];
      current.push(row);
      groups.set(row.recipient_ref, current);
      return groups;
    }, new Map()).values()]
    : due.map((row) => [row]);
  let sent = 0;
  for (const batch of batches) {
    const recipientRef = batch[0].recipient_ref;
    if (digestTime) {
      const lastDigest = await database.query(
        `SELECT last_sent_at FROM notification_email_digest_sends WHERE recipient_ref = $1`,
        [recipientRef],
      );
      if (lastDigest.rows[0]
        && localDateTime(new Date(lastDigest.rows[0].last_sent_at), timeZone).date === localNow.date) {
        const deferUntil = new Date(now.getTime() + 60 * 60 * 1000);
        await database.query(
          `UPDATE notification_email_queue
           SET status = 'pending', next_attempt_at = $1, updated_at = NOW()
           WHERE id = ANY($2::bigint[])`,
          [deferUntil, batch.map(({ queue_id }) => Number(queue_id))],
        );
        continue;
      }
    }

    const content = emailContent(batch);
    try {
      await emailSender(
        { email: batch[0].recipient_email, ...content },
        environment,
        undefined,
        { timeoutMs: 10_000, maxAttempts: 1 },
      );
      await markQueueRows(database, batch, { queueStatus: 'sent', logStatus: 'sent' });
      if (digestTime) {
        await database.query(
          `INSERT INTO notification_email_digest_sends (recipient_ref, last_sent_at)
           VALUES ($1, NOW())
           ON CONFLICT (recipient_ref) DO UPDATE SET last_sent_at = EXCLUDED.last_sent_at`,
          [recipientRef],
        );
      }
      sent += batch.length;
    } catch (error) {
      const attempts = Math.max(...batch.map(({ attempts }) => Number(attempts) || 0)) + 1;
      const retryAt = attempts < EMAIL_MAX_ATTEMPTS
        ? new Date(now.getTime() + EMAIL_RETRY_DELAYS_MS[Math.min(attempts - 1, EMAIL_RETRY_DELAYS_MS.length - 1)])
        : null;
      await markQueueRows(database, batch, {
        queueStatus: retryAt ? 'pending' : 'failed',
        logStatus: retryAt ? 'pending' : 'failed',
        errorCategory: safeEmailErrorCategory(error),
        retryAt,
      });
      logger.warn('Administrator notification email delivery failed.', {
        eventKeys: [...new Set(batch.map(({ event_key }) => event_key))],
        errorCategory: safeEmailErrorCategory(error),
      });
    }
  }

  await database.query(
    `DELETE FROM notification_delivery_log log
     WHERE log.created_at < NOW() - ($1::integer * INTERVAL '1 day')
       AND log.status <> 'pending'
       AND NOT EXISTS (
         SELECT 1 FROM notification_email_queue queue
         WHERE queue.delivery_log_id = log.id AND queue.status IN ('pending', 'processing')
       )`,
    [DELIVERY_LOG_RETENTION_DAYS],
  );
  return sent;
}

export function startAdminNotificationEmailScheduler(options) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await processAdminNotificationEmailQueue(options);
    } catch (error) {
      (options.logger || console).error('Administrator notification email queue failed.', {
        errorCode: String(error?.code || error?.name || 'UNCLASSIFIED'),
      });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void run(); }, 15_000);
  timer.unref?.();
  void run();
  return () => clearInterval(timer);
}
