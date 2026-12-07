import assert from 'node:assert/strict';
import express from 'express';
import { after, before, test } from 'node:test';
import { createPostgresCustomerSupportRouter } from '../src/routes/postgresCustomerSupport.js';

const ticketRow = {
  id: 54,
  user_id: 7,
  booking_id: 30,
  subject: 'Payment confirmation',
  details: 'My payment has not been confirmed yet.',
  category: 'payments',
  priority: 'medium',
  status: 'under_review',
  resolution: null,
  created_at: '2026-10-10T10:00:00.000Z',
  updated_at: '2026-10-11T10:00:00.000Z',
  event_title: 'Autumn Celebration',
};
const supportPermissions = [
  'support.tickets.view_own',
  'support.tickets.create_own',
  'support.tickets.reply_own',
];
let actorId = 7;
let statements = [];
let currentStatus = 'under_review';
let nextMessageId = 100;
let nextTicketId = 80;

const database = {
  dialect: 'postgres',
  async query(sql, values = []) {
    statements.push({ sql, values });
    if (sql.includes('COUNT(*) FILTER')) {
      return { rows: [{ open: 1, in_progress: 2, resolved: 3, closed: 4 }] };
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS total FROM complaints')) {
      return { rows: [{ total: actorId === 7 ? 1 : 0 }] };
    }
    if (sql.includes('ORDER BY c.updated_at DESC, c.id DESC')) {
      return { rows: actorId === 7 ? [{ ...ticketRow, status: currentStatus }] : [] };
    }
    if (sql.includes('WHERE e.organizer_id = $1')) {
      return { rows: [{ id: 30, event_title: 'Autumn Celebration', vendor_name: 'Garden Venue' }] };
    }
    if (sql.startsWith('SELECT c.id, c.user_id') && sql.includes('WHERE c.id = $1 AND c.user_id = $2')) {
      return { rows: Number(values[1]) === 7 ? [{ ...ticketRow, status: currentStatus }] : [] };
    }
    if (sql.startsWith('SELECT id, status FROM complaints WHERE id = $1 AND user_id = $2')) {
      return { rows: Number(values[1]) === 7 ? [{ id: Number(values[0]), status: currentStatus }] : [] };
    }
    if (sql.startsWith('SELECT b.id FROM bookings')) {
      return { rows: Number(values[1]) === 7 && Number(values[0]) === 30 ? [{ id: 30 }] : [] };
    }
    if (sql.startsWith('SELECT id, original_name, content_type, file_size, created_at')) return { rows: [] };
    if (sql.startsWith('SELECT m.id, m.sender_id, m.sender_role')) return { rows: [] };
    if (sql.startsWith('SELECT h.id, h.actor_id')) return { rows: [] };
    if (sql.startsWith('SELECT event_key, in_app_enabled')) return { rows: [] };
    if (sql.startsWith('SELECT grouping_enabled FROM notification_delivery_preferences')) {
      return { rows: [{ grouping_enabled: false }] };
    }
    if (sql.startsWith('SELECT DISTINCT u.id, u.email')) return { rows: [{ id: 91, email: 'admin@example.test' }] };
    if (sql.startsWith('INSERT INTO notification_event_dedupe')) return { rows: [{ event_key: values[0] }] };
    if (sql.startsWith('INSERT INTO notifications')) return { rows: [{ id: 501 }] };
    if (sql.startsWith('INSERT INTO notification_event_items')) return { rows: [] };
    if (sql.startsWith('SELECT COUNT(*)::integer AS total') && sql.includes('notification_event_items')) return { rows: [{ total: 1 }] };
    if (sql.startsWith('INSERT INTO complaint_messages')) {
      nextMessageId += 1;
      return { rows: [{ id: nextMessageId, created_at: '2026-10-12T10:00:00.000Z' }] };
    }
    if (sql.startsWith('INSERT INTO complaints')) {
      nextTicketId += 1;
      return { rows: [{ id: nextTicketId, created_at: '2026-10-12T10:00:00.000Z', updated_at: '2026-10-12T10:00:00.000Z' }] };
    }
    if (sql.startsWith('INSERT INTO complaint_attachments')) return { rows: [{ id: 42 }] };
    if (sql.startsWith('UPDATE complaints SET status')) {
      currentStatus = values[0] === 'closed' ? 'closed' : 'open';
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE complaints SET updated_at')) return { rows: [] };
    return { rows: [] };
  },
  async inTransaction(work) {
    return work(this);
  },
};

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  actorId = Number(req.get('x-support-user') || 7);
  req.cookies = { platform_session: 'support-test-session' };
  req.platformUser = {
    id: actorId,
    role: req.get('x-support-role') || 'customer',
    permissions: req.get('x-support-permissions') === 'none' ? [] : supportPermissions,
  };
  next();
});
app.use('/api/customer/support', createPostgresCustomerSupportRouter({ database }));
app.use((error, _req, res, _next) => {
  res.status(error.status || 500).json({ error: error.message });
});
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function request(path, { userId = 7, role = 'customer', ...options } = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Cookie', 'platform_session=support-test-session');
  headers.set('x-support-user', String(userId));
  headers.set('x-support-role', role);
  return fetch(`${baseUrl}/api/customer/support${path}`, {
    ...options,
    headers,
    signal: AbortSignal.timeout(8000),
  });
}

test('customer FAQs are grouped and authenticated customer roles are required', async () => {
  const response = await request('/faqs');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.ok(body.data.length > 0);
  assert.deepEqual(new Set(body.data.map((faq) => faq.category)), new Set(['Bookings', 'Payments', 'Account', 'Events']));
  assert.equal((await request('/faqs', { role: 'provider' })).status, 403);
  assert.equal((await request('/faqs', { headers: { 'x-support-permissions': 'none' } })).status, 403);
});

test('ticket list is scoped to the signed-in customer and returns live status counts', async () => {
  statements = [];
  const response = await request('/tickets');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data[0].reference, 'TKT-2026-054');
  assert.equal(body.data[0].status, 'in_progress');
  assert.deepEqual(body.counts, { open: 1, in_progress: 2, resolved: 3, closed: 4 });
  assert.equal(body.bookings[0].id, 30);
  assert.ok(statements.some(({ sql, values }) => sql.includes('c.user_id = $1') && values[0] === 7));
  assert.ok(statements.some(({ sql }) => sql.includes('LIMIT $2 OFFSET $3')));
  assert.equal((await request('/tickets/54', { userId: 8 })).status, 404);
});

test('ticket creation validates ownership and notifies admins with a linked ticket reference', async () => {
  statements = [];
  const response = await request('/tickets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'payments',
      bookingId: 30,
      subject: 'Payment\u0000 confirmation',
      description: 'Please help confirm the payment for this booking.',
    }),
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.match(body.data.reference, /^TKT-2026-\d{3}$/);
  assert.ok(statements.some(({ sql }) => sql.includes('e.organizer_id = $2')));
  const savedTicket = statements.find(({ sql }) => sql.startsWith('INSERT INTO complaints'));
  assert.equal(savedTicket.values[2], 'Payment confirmation');
  const adminNotification = statements.find(({ sql }) => sql.startsWith('INSERT INTO notifications'));
  assert.equal(adminNotification.values[5], String(body.data.id));
  assert.equal((await request('/tickets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'payments',
      bookingId: 999,
      subject: 'Wrong booking',
      description: 'This booking does not belong to this customer.',
    }),
  })).status, 404);
});

test('ticket creation rejects attachments whose content does not match the declared type', async () => {
  const body = new FormData();
  body.append('category', 'events');
  body.append('subject', 'Attachment validation');
  body.append('description', 'This upload should be rejected because it is not a PNG.');
  body.append('attachments', new Blob(['not a png'], { type: 'image/png' }), '../unsafe.png');
  const response = await request('/tickets', { method: 'POST', body });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /does not match an allowed file type/i);
});

test('customer replies stay private, update the ticket, and notify admins with the ticket link', async () => {
  statements = [];
  currentStatus = 'under_review';
  const response = await request('/tickets/54/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Here is an update about my payment.' }),
  });
  assert.equal(response.status, 201);
  const customerReply = statements.find(({ sql }) => sql.includes('INSERT INTO complaint_messages'));
  assert.ok(customerReply);
  assert.deepEqual(customerReply.values.slice(0, 3), [54, 7, 'customer']);
  assert.equal(customerReply.values[3], 'Here is an update about my payment.');
  const adminNotification = statements.find(({ sql }) => sql.startsWith('INSERT INTO notifications'));
  assert.equal(adminNotification.values[5], '54');
  assert.equal((await request('/tickets/54/reply', {
    userId: 8,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'A private reply from another user.' }),
  })).status, 404);
});

test('customer ticket status actions require ownership and allow reopening closed tickets', async () => {
  currentStatus = 'under_review';
  const closed = await request('/tickets/54/close', { method: 'POST' });
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).data.status, 'closed');
  currentStatus = 'closed';
  const reopened = await request('/tickets/54/reopen', { method: 'POST' });
  assert.equal(reopened.status, 200);
  assert.equal((await reopened.json()).data.status, 'open');
  assert.equal((await request('/tickets/54/close', { userId: 8, method: 'POST' })).status, 404);
});
