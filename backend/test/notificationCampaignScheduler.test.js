import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchDueNotificationCampaigns } from '../src/lib/notificationCampaignScheduler.js';

function createDatabase(channel = 'in_app') {
  const campaign = {
    id: 17,
    title: 'Event schedule update',
    message: 'The event schedule has changed.',
    notification_type: 'announcement',
    recipient_ids: [21],
    delivery_channel: channel,
    created_by: 8,
  };
  const delivery = { id: 51, user_id: 21, delivery_status: 'pending', status: 'queued' };
  const actions = [];
  return {
    campaign,
    delivery,
    actions,
    async query(sql) {
      if (sql.startsWith('UPDATE notification_campaigns') && sql.includes("SET status = 'scheduled'")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT id FROM notification_campaigns')) return { rows: [{ id: campaign.id }] };
      if (sql.startsWith('UPDATE notification_campaigns') && sql.includes("SET status = 'processing'")) {
        return { rows: [{ ...campaign }], rowCount: 1 };
      }
      if (sql.startsWith('SELECT id, email FROM users')) {
        return { rows: [{ id: 21, email: 'customer@example.test' }] };
      }
      if (sql.startsWith('INSERT INTO notifications')) {
        actions.push('delivery-created');
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO notification_history')) {
        actions.push('history-created');
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE notifications') && sql.includes('delivery_attempts = delivery_attempts + 1')) {
        delivery.delivery_status = 'delivered';
        delivery.status = 'sent';
        actions.push('delivery-confirmed');
        return { rows: [{ id: delivery.id }], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE notification_campaigns') && sql.includes('SET updated_at = CURRENT_TIMESTAMP')) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT COUNT(*)::integer AS total')) {
        return { rows: [{ total: 1, delivered: 1, failed: 0, pending: 0 }] };
      }
      if (sql.startsWith('UPDATE notification_campaigns') && sql.includes('SET status = $1')) {
        campaign.status = 'sent';
        return { rows: [{ id: campaign.id }], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO audit_logs')) {
        actions.push('audit-recorded');
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected campaign scheduler query: ${sql}`);
    },
    async inTransaction(work) {
      return work(this);
    },
  };
}

test('scheduled in-app campaign creates recipient notifications and records completion', async () => {
  const database = createDatabase();
  const count = await dispatchDueNotificationCampaigns({ database });

  assert.equal(count, 1);
  assert.equal(database.campaign.status, 'sent');
  assert.deepEqual(database.actions, [
    'delivery-created',
    'history-created',
    'audit-recorded',
  ]);
});

test('scheduled email campaigns are marked delivered only after provider confirmation', async () => {
  const database = createDatabase('email');
  let sends = 0;
  await dispatchDueNotificationCampaigns({
    database,
    emailConfigured: () => true,
    emailSender: async () => {
      sends += 1;
      return { messageId: 'provider-confirmed-1' };
    },
  });

  assert.equal(sends, 1);
  assert.equal(database.delivery.delivery_status, 'delivered');
  assert.equal(database.campaign.status, 'sent');
  assert.ok(database.actions.includes('delivery-confirmed'));
  assert.ok(database.actions.includes('audit-recorded'));
});
