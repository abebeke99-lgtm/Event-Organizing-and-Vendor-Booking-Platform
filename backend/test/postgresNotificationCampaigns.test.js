import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresAdminNotificationsRouter } from '../src/routes/postgresAdminNotifications.js';

const campaigns = new Map();
const auditEntries = [];
const recipients = [{ id: 21, email: 'customer@example.test' }];
let nextId = 1;

const database = {
  async query(sql, values = []) {
    if (sql.includes('id = ANY($1::bigint[])')) {
      const requested = new Set(values[0].map(Number));
      return { rows: recipients.filter((recipient) => requested.has(recipient.id)) };
    }
    if (sql.includes('SELECT DISTINCT u.id, u.email FROM users')) return { rows: recipients };
    if (sql.includes('FROM notification_campaigns WHERE idempotency_key = $1')) {
      const campaign = [...campaigns.values()].find((item) => item.idempotency_key === values[0]);
      return { rows: campaign ? [{ ...campaign }] : [] };
    }
    if (sql.startsWith('INSERT INTO notification_campaigns')) {
      const campaign = {
        id: nextId++,
        title: values[0],
        message: values[1],
        notification_type: values[2],
        recipient_type: values[3],
        recipient_ids: JSON.parse(values[4]),
        delivery_channel: values[5],
        scheduled_at: values[6],
        status: 'scheduled',
        is_active: values[7],
        idempotency_key: values[8],
        created_by: values[9],
      };
      campaigns.set(campaign.id, campaign);
      return { rows: [{ id: campaign.id }], rowCount: 1 };
    }
    if (sql.includes('FROM notification_campaigns WHERE id = $1 AND archived_at IS NULL FOR UPDATE')) {
      const campaign = campaigns.get(Number(values[0]));
      return { rows: campaign && !campaign.archived_at ? [{ ...campaign }] : [] };
    }
    if (sql.includes('SELECT COUNT(*)::integer AS total FROM records')) {
      const requestedKind = values[2];
      const total = requestedKind === 'campaign'
        ? (values[1] ? 1 : 0)
        : requestedKind === 'notification' ? 3 : 4;
      return { rows: [{ total }] };
    }
    if (sql.includes('AS notification_count')) {
      return {
        rows: [{
          total: values[1] ? 4 : 3,
          unread: 2,
          notification_count: 3,
          campaign_count: values[1] ? 1 : 0,
          announcements: 1,
          system_alerts: 0,
        }],
      };
    }
    if (sql.includes('SELECT kind, target_id, title, message')) {
      const requestedKind = values[2];
      if (requestedKind === 'campaign' && values[1]) {
        return {
          rows: [{
            kind: 'campaign', target_id: 17, title: 'Platform update', message: 'A scheduled update.',
            notification_type: 'announcement', sender: 'Administrator', recipient: 'all',
            created_at: new Date().toISOString(), delivery_status: 'pending', is_read: false,
            delivery_channel: 'in_app', delivery_attempts: 0, can_edit: true, can_archive: true,
            campaign_status: 'scheduled', recipient_count: 2, read_count: 0, unread_count: 2,
            read_at: null, scheduled_at: null, is_active: true,
          }],
        };
      }
      if (requestedKind === 'notification') {
        return {
          rows: [{
            kind: 'notification', target_id: 18, title: 'Booking update', message: 'Your booking changed.',
            notification_type: 'booking', sender: 'System', recipient: 'Administrator',
            created_at: new Date().toISOString(), delivery_status: 'delivered', is_read: false,
            delivery_channel: 'in_app', delivery_attempts: 1, can_edit: false, can_archive: true,
            campaign_status: null, recipient_count: 1, read_count: 0, unread_count: 1,
            read_at: null, scheduled_at: null, is_active: true,
          }],
        };
      }
      return { rows: [] };
    }
    if (sql.includes('h.action IN (')) return { rows: [] };
    if (sql.startsWith('UPDATE notification_campaigns') && sql.includes('SET title = $1')) {
      const campaign = campaigns.get(Number(values[9]));
      if (!campaign || campaign.status !== 'scheduled') return { rows: [], rowCount: 0 };
      Object.assign(campaign, {
        title: values[0], message: values[1], notification_type: values[2],
        recipient_type: values[3], recipient_ids: JSON.parse(values[4]),
        delivery_channel: values[5], scheduled_at: values[6], is_active: values[7],
      });
      return { rows: [{ id: campaign.id }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE notification_campaigns') && sql.includes('SET archived_at = CURRENT_TIMESTAMP')) {
      const campaign = campaigns.get(Number(values[1]));
      if (!campaign || campaign.archived_at) return { rows: [], rowCount: 0 };
      campaign.archived_at = new Date().toISOString();
      campaign.status = 'cancelled';
      campaign.is_active = false;
      return { rows: [{ id: campaign.id, title: campaign.title }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      auditEntries.push({ sql, values });
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`Unexpected notification campaign query: ${sql}`);
  },
  async inTransaction(work) {
    return work(this);
  },
};

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.admin = { id: 8 };
  req.user = {
    permissions: req.get('x-test-permissions') === 'view-only'
      ? ['notifications.view']
      : ['notifications.view', 'notifications.manage'],
  };
  next();
});
app.use('/api/admin', createPostgresAdminNotificationsRouter({ database }));
app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}/api/admin`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function request(path, { method = 'GET', body, viewOnly = false } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(viewOnly ? { 'X-Test-Permissions': 'view-only' } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function validCampaign(overrides = {}) {
  return {
    title: 'Scheduled event notice',
    message: 'Please review the updated event schedule.',
    notificationType: 'announcement',
    recipientType: 'all',
    recipientIds: [],
    channel: 'in_app',
    scheduledAt: null,
    isActive: true,
    idempotencyKey: 'notification-campaign-test-001',
    ...overrides,
  };
}

test('notification campaign management requires manage permission', async () => {
  const response = await request('/notifications/recipients', { viewOnly: true });
  assert.equal(response.status, 403);
});

test('notification management separates notifications and campaigns with permission-scoped counts', async () => {
  const notificationView = await request('/notifications/management?kind=notification');
  assert.equal(notificationView.status, 200);
  const notificationData = (await notificationView.json()).data;
  assert.equal(notificationData[0].kind, 'notification');
  assert.equal(notificationData[0].id, 18);

  const campaignView = await request('/notifications/management?kind=campaign');
  assert.equal(campaignView.status, 200);
  const campaignResult = await campaignView.json();
  assert.equal(campaignResult.data[0].kind, 'campaign');
  assert.equal(campaignResult.summary.notificationCount, 3);
  assert.equal(campaignResult.summary.campaignCount, 1);

  const viewOnlyCampaigns = await request('/notifications/management?kind=campaign', { viewOnly: true });
  assert.equal(viewOnlyCampaigns.status, 200);
  const restrictedResult = await viewOnlyCampaigns.json();
  assert.equal(restrictedResult.data.length, 0);
  assert.equal(restrictedResult.pagination.total, 0);
  assert.equal(restrictedResult.summary.campaignCount, 0);
});

test('campaigns are created idempotently, editable before dispatch, and archived with audit records', async () => {
  campaigns.clear();
  auditEntries.length = 0;
  nextId = 1;
  const created = await request('/notifications/campaigns', {
    method: 'POST',
    body: validCampaign(),
  });
  assert.equal(created.status, 202);
  const createdData = (await created.json()).data;
  assert.equal(createdData.recipientCount, 1);
  assert.equal(campaigns.get(createdData.id).recipient_ids[0], 21);
  assert.equal(auditEntries.length, 1);

  const duplicate = await request('/notifications/campaigns', {
    method: 'POST',
    body: validCampaign(),
  });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).data.existing, true);

  const updated = await request(`/notifications/campaigns/${createdData.id}`, {
    method: 'PATCH',
    body: {
      ...validCampaign(),
      title: 'Updated event notice',
      idempotencyKey: undefined,
    },
  });
  assert.equal(updated.status, 200);
  assert.equal(campaigns.get(createdData.id).title, 'Updated event notice');

  const archived = await request(`/notifications/campaigns/${createdData.id}`, { method: 'DELETE' });
  assert.equal(archived.status, 200);
  assert.equal(campaigns.get(createdData.id).status, 'cancelled');
  assert.equal(auditEntries.length, 3);
});

test('campaign creation rejects invalid recipients and past schedules', async () => {
  const past = await request('/notifications/campaigns', {
    method: 'POST',
    body: validCampaign({
      idempotencyKey: 'notification-campaign-test-002',
      scheduledAt: '2020-01-01T10:00:00.000Z',
    }),
  });
  assert.equal(past.status, 400);

  const unknownRecipient = await request('/notifications/campaigns', {
    method: 'POST',
    body: validCampaign({
      idempotencyKey: 'notification-campaign-test-003',
      recipientType: 'selected',
      recipientIds: [999],
    }),
  });
  assert.equal(unknownRecipient.status, 400);
});
