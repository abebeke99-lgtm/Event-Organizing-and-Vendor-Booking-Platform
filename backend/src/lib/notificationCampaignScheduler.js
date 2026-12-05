import { isNotificationEmailConfigured, sendNotificationEmail } from './notificationService.js';
import { sanitizeAuditDetails } from './auditSanitizer.js';

const CLAIM_LIMIT = 10;

function recipientIds(value) {
  if (Array.isArray(value)) return value.map(Number).filter(Number.isSafeInteger);
  if (typeof value === 'string') {
    try {
      return recipientIds(JSON.parse(value));
    } catch (error) {
      throw new Error('Stored notification campaign recipients are invalid.', { cause: error });
    }
  }
  return [];
}

async function writeCampaignAudit(transaction, campaign, action, details) {
  await transaction.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, outcome, severity)
     VALUES ($1, $2, 'notification_campaign', $3, $4::jsonb, 'success', 'info')`,
    [
      campaign.created_by,
      action,
      String(campaign.id),
      JSON.stringify(sanitizeAuditDetails(details)),
    ],
  );
}

async function claimCampaigns(database) {
  return database.inTransaction(async (transaction) => {
    await transaction.query(
      `UPDATE notification_campaigns
       SET status = 'scheduled'
       WHERE status = 'processing' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '10 minutes'
         AND archived_at IS NULL`,
    );
    const due = await transaction.query(
      `SELECT id FROM notification_campaigns
       WHERE status = 'scheduled' AND is_active = TRUE AND archived_at IS NULL
         AND (scheduled_at IS NULL OR scheduled_at <= CURRENT_TIMESTAMP)
       ORDER BY scheduled_at NULLS FIRST, id
       LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [CLAIM_LIMIT],
    );
    const campaigns = [];
    for (const row of due.rows) {
      const claimed = await transaction.query(
        `UPDATE notification_campaigns SET status = 'processing'
         WHERE id = $1 AND status = 'scheduled'
         RETURNING id, title, message, notification_type, recipient_ids,
                   delivery_channel, created_by`,
        [row.id],
      );
      if (claimed.rows[0]) campaigns.push(claimed.rows[0]);
    }
    return campaigns;
  });
}

async function createDeliveries(database, campaign) {
  return database.inTransaction(async (transaction) => {
    const ids = recipientIds(campaign.recipient_ids);
    if (!ids.length) return [];
    const recipients = await transaction.query(
      `SELECT id, email FROM users
       WHERE id = ANY($1::bigint[]) AND status = 'active'
       ORDER BY id`,
      [ids],
    );
    for (const recipient of recipients.rows) {
      await transaction.query(
        `INSERT INTO notifications
           (user_id, title, message, notification_type, idempotency_key,
            delivery_channel, delivery_status, status, campaign_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          recipient.id,
          campaign.title,
          campaign.message,
          campaign.notification_type,
          `campaign:${campaign.id}:${recipient.id}`,
          campaign.delivery_channel,
          campaign.delivery_channel === 'in_app' ? 'delivered' : 'pending',
          campaign.delivery_channel === 'in_app' ? 'sent' : 'queued',
          campaign.id,
        ],
      );
      await transaction.query(
        `INSERT INTO notification_history (notification_id, actor_id, action, details)
         SELECT id, $2, 'created', $3::jsonb
         FROM notifications
         WHERE campaign_id = $1 AND user_id = $4
           AND NOT EXISTS (
             SELECT 1 FROM notification_history h
             WHERE h.notification_id = notifications.id AND h.action = 'created'
           )`,
        [
          campaign.id,
          campaign.created_by,
          JSON.stringify({ source: 'notification_campaign', campaignId: Number(campaign.id) }),
          recipient.id,
        ],
      );
    }
    return recipients.rows.map((row) => ({ id: Number(row.id), email: row.email }));
  });
}

async function recordEmailResult(database, campaign, recipient, delivered, safeError, messageId) {
  await database.inTransaction(async (transaction) => {
    const result = await transaction.query(
      `UPDATE notifications
       SET delivery_status = $1, status = $2, delivery_attempts = delivery_attempts + 1,
           last_delivery_error = $3
       WHERE campaign_id = $4 AND user_id = $5 AND delivery_channel = 'email'
         AND delivery_status = 'pending'
       RETURNING id`,
      [delivered ? 'delivered' : 'failed', delivered ? 'sent' : 'failed', safeError, campaign.id, recipient.id],
    );
    if (result.rowCount) {
      await transaction.query(
        `INSERT INTO notification_history (notification_id, actor_id, action, details)
         VALUES ($1, $2, $3, $4::jsonb)`,
        [
          result.rows[0].id,
          campaign.created_by,
          delivered ? 'email_delivered' : 'email_failed',
          JSON.stringify(delivered
            ? { providerMessageId: messageId || null }
            : { error: safeError }),
        ],
      );
    }
    await transaction.query(
      'UPDATE notification_campaigns SET updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND status = $2',
      [campaign.id, 'processing'],
    );
  });
}

async function finishCampaign(database, campaign) {
  await database.inTransaction(async (transaction) => {
    const counts = await transaction.query(
      `SELECT COUNT(*)::integer AS total,
              COUNT(*) FILTER (WHERE delivery_status = 'delivered')::integer AS delivered,
              COUNT(*) FILTER (WHERE delivery_status = 'failed')::integer AS failed,
              COUNT(*) FILTER (WHERE delivery_status = 'pending')::integer AS pending
       FROM notifications WHERE campaign_id = $1`,
      [campaign.id],
    );
    const totals = counts.rows[0] || {};
    if (Number(totals.pending || 0) > 0) return;
    const status = Number(totals.total || 0) === 0 || Number(totals.delivered || 0) === 0
      ? 'failed'
      : Number(totals.failed || 0) > 0 ? 'partial' : 'sent';
    const updated = await transaction.query(
      `UPDATE notification_campaigns SET status = $1
       WHERE id = $2 AND status = 'processing' AND archived_at IS NULL
       RETURNING id`,
      [status, campaign.id],
    );
    if (updated.rowCount) {
      await writeCampaignAudit(transaction, campaign, `notification_campaign.${status}`, {
        delivered: Number(totals.delivered || 0),
        failed: Number(totals.failed || 0),
        total: Number(totals.total || 0),
      });
    }
  });
}

export async function dispatchDueNotificationCampaigns({
  database,
  emailConfigured = isNotificationEmailConfigured,
  emailSender = sendNotificationEmail,
}) {
  const campaigns = await claimCampaigns(database);
  for (const campaign of campaigns) {
    try {
      const recipients = await createDeliveries(database, campaign);
      if (campaign.delivery_channel === 'email') {
        for (const recipient of recipients) {
          if (!emailConfigured()) {
            await recordEmailResult(database, campaign, recipient, false, 'EMAIL_NOT_CONFIGURED', null);
            continue;
          }
          try {
            const result = await emailSender({
              email: recipient.email,
              title: campaign.title,
              message: campaign.message,
            });
            await recordEmailResult(database, campaign, recipient, true, null, result?.messageId);
          } catch (error) {
            await recordEmailResult(
              database,
              campaign,
              recipient,
              false,
              String(error?.code || error?.name || 'EMAIL_DELIVERY_FAILED').slice(0, 100),
              null,
            );
          }
        }
      }
      await finishCampaign(database, campaign);
    } catch (error) {
      await database.inTransaction(async (transaction) => {
        await transaction.query(
          `UPDATE notification_campaigns SET status = 'failed'
           WHERE id = $1 AND status = 'processing' AND archived_at IS NULL`,
          [campaign.id],
        );
        await writeCampaignAudit(transaction, campaign, 'notification_campaign.failed', {
          error: String(error?.code || error?.name || 'CAMPAIGN_DISPATCH_FAILED').slice(0, 100),
        });
      });
      throw error;
    }
  }
  return campaigns.length;
}

export function startNotificationCampaignScheduler({
  database,
  intervalMs = 15000,
  logger = console,
}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await dispatchDueNotificationCampaigns({ database });
    } catch (error) {
      logger.error('Notification campaign dispatch failed:', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => { void run(); }, intervalMs);
  timer.unref?.();
  void run();
  return () => clearInterval(timer);
}
