import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createPostgresOrganizerPlanningRouter } from '../src/routes/postgresOrganizerPlanning.js';

function createServer({
  role = 'provider',
  isOrganizer = true,
  permissions = ['favorites.manage_own', 'messages.view', 'messages.send'],
} = {}) {
  const statements = [];
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('booking_count') && sql.includes('FROM events e')) {
        return { rows: [{
          id: '12',
          title: 'Conference',
          event_type: 'Business',
          start_date: '2027-04-15T10:00:00.000Z',
          status: 'active',
          budget: '4500',
          booking_count: '3',
          committed_amount: '1200',
          planned_expenses: '900',
          actual_expenses: '750',
        }] };
      }
      if (sql.includes('FROM favorites f')) {
        return { rows: [{
          id: 12,
          business_name: 'Verified Vendor',
          city: 'Addis Ababa',
          description: 'Catering provider',
          verification_status: 'verified',
          category: 'Catering',
        }] };
      }
      if (sql.includes('SELECT id FROM vendor_profiles') && sql.includes("verification_status = 'verified'")) {
        return { rows: [{ id: values[0] }] };
      }
      if (sql.startsWith('INSERT INTO favorites')) return { rows: [{ id: 66 }] };
      if (sql.startsWith('DELETE FROM favorites')) return { rows: [{ vendor_id: values[1] }] };
      if (sql.includes('FROM messages m') && sql.includes('sender.full_name')) {
        return { rows: [{
          id: 55,
          booking_id: 81,
          sender_id: 41,
          recipient_id: 66,
          subject: 'Event update',
          body: 'Please confirm the arrival time.',
          read_at: null,
          created_at: '2027-04-01T10:00:00.000Z',
          sender_name: 'Organizer',
          recipient_name: 'Vendor',
          event_id: 12,
          event_title: 'Conference',
          vendor_name: 'Verified Vendor',
        }] };
      }
      if (sql.includes('SELECT b.id, e.id AS event_id') && sql.includes('vendor_user_id')) {
        return values[0] === 81 && values[1] === 41 ? { rows: [{
          id: 81,
          event_id: 12,
          event_title: 'Conference',
          vendor_user_id: 66,
          vendor_name: 'Verified Vendor',
        }] } : { rows: [] };
      }
      if (sql.startsWith('INSERT INTO messages')) return { rows: [{ id: 55 }] };
      if (sql.startsWith('INSERT INTO notifications')) return { rows: [{ id: 90 }] };
      if (sql.startsWith('UPDATE messages')) {
        return values[0] === 55 && values[1] === 41 ? { rows: [{ id: 55 }] } : { rows: [] };
      }
      return {
        rows: [],
      };
    },
    async inTransaction(action) {
      return action(this);
    },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.platformUser = { id: 41, role, is_organizer: isOrganizer };
    req.permissions = permissions;
    next();
  });
  app.use('/api/platform/organizer', createPostgresOrganizerPlanningRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return { server, statements };
}

async function withServer(options, run) {
  const harness = createServer(options);
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/platform/organizer`, harness);
  } finally {
    harness.server.close();
  }
}

test('organizer reports return numeric summaries scoped to the logged-in organizer', async () => {
  await withServer({}, async (root, { statements }) => {
    const response = await fetch(`${root}/reports?eventId=12&dateFrom=2027-04-01&dateTo=2027-04-30`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      data: [{
        id: 12,
        title: 'Conference',
        type: 'Business',
        startDate: '2027-04-15T10:00:00.000Z',
        status: 'active',
        budget: 4500,
        bookingCount: 3,
        committedAmount: 1200,
        plannedExpenses: 900,
        actualExpenses: 750,
      }],
    });

    const [reportQuery] = statements;
    assert.deepEqual(reportQuery.values, [41, 12, '2027-04-01', '2027-04-30']);
    assert.match(reportQuery.sql, /e\.organizer_id = \$1/);
    assert.match(reportQuery.sql, /e\.id = \$2/);
    assert.match(reportQuery.sql, /e\.start_date >= \$3::date/);
    assert.match(reportQuery.sql, /e\.start_date < \(\$4::date \+ INTERVAL '1 day'\)/);
    assert.doesNotMatch(reportQuery.sql, /\?/);
  });
});

test('organizer reports reject invalid filters and non-organizers', async () => {
  await withServer({}, async (root, { statements }) => {
    const invalidFilter = await fetch(`${root}/reports?dateFrom=2027-04-31`);
    assert.equal(invalidFilter.status, 400);
    assert.equal(statements.length, 0);
  });

  await withServer({ isOrganizer: false }, async (root, { statements }) => {
    const response = await fetch(`${root}/reports`);
    assert.equal(response.status, 403);
    assert.equal(statements.length, 0);
  });
});

test('organizer favorites and messages are permission-checked and account-scoped', async () => {
  await withServer({}, async (root, { statements }) => {
    const favorites = await fetch(`${root}/favorites`);
    assert.equal(favorites.status, 200);
    assert.deepEqual((await favorites.json()).data, [{
      id: 12,
      name: 'Verified Vendor',
      category: 'Catering',
      city: 'Addis Ababa',
      description: 'Catering provider',
      verified: true,
    }]);
    assert.deepEqual(statements[0].values, [41]);
    assert.match(statements[0].sql, /f\.user_id = \$1/);

    const saved = await fetch(`${root}/favorites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vendorId: 12 }),
    });
    assert.equal(saved.status, 201);
    assert.deepEqual((await saved.json()).data, { id: 66, vendorId: 12 });
    assert.ok(statements.some(({ sql, values }) => (
      sql.startsWith('INSERT INTO favorites') && values[0] === 41 && values[1] === 12
    )));

    const removed = await fetch(`${root}/favorites/12`, { method: 'DELETE' });
    assert.equal(removed.status, 204);
    assert.ok(statements.some(({ sql, values }) => (
      sql.startsWith('DELETE FROM favorites') && values[0] === 41 && values[1] === 12
    )));

    const messages = await fetch(`${root}/messages`);
    assert.equal(messages.status, 200);
    const message = (await messages.json()).data[0];
    assert.equal(message.eventTitle, 'Conference');
    assert.equal(message.vendorName, 'Verified Vendor');
    assert.equal(message.recipientId, 66);
    const messageListQuery = statements.find(({ sql }) => sql.includes('FROM messages m') && sql.includes('sender.full_name'));
    assert.deepEqual(messageListQuery.values, [41]);
    assert.match(messageListQuery.sql, /e\.organizer_id = \$1/);

    const sent = await fetch(`${root}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId: 81, body: 'Please confirm the arrival time.' }),
    });
    assert.equal(sent.status, 201);
    assert.deepEqual((await sent.json()).data, { id: 55, bookingId: 81, eventId: 12, status: 'sent' });
    assert.ok(statements.some(({ sql, values }) => (
      sql.includes('e.organizer_id = $2') && values[0] === 81 && values[1] === 41
    )));
    assert.ok(statements.some(({ sql, values }) => (
      sql.startsWith('INSERT INTO messages') && values[0] === 41 && values[1] === 66
    )));

    const read = await fetch(`${root}/messages/55/read`, { method: 'POST' });
    assert.equal(read.status, 200);
    assert.ok(statements.some(({ sql, values }) => (
      sql.startsWith('UPDATE messages') && values[0] === 55 && values[1] === 41
    )));
  });

  await withServer({ permissions: [] }, async (root) => {
    const response = await fetch(`${root}/favorites`);
    assert.equal(response.status, 403);
  });

  await withServer({ isOrganizer: false }, async (root) => {
    const response = await fetch(`${root}/messages`);
    assert.equal(response.status, 403);
  });
});
