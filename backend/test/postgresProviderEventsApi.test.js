import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';
import { createPostgresProviderEventsRouter } from '../src/routes/postgresProviderEvents.js';

function providerEventRow(overrides = {}) {
  return {
    id: 8,
    title: 'Wedding Celebration',
    event_type: 'Wedding',
    description: 'An evening celebration',
    city: 'Addis Ababa',
    venue: 'Grand Hall',
    start_date: '2027-12-28T15:00:00.000Z',
    end_date: '2027-12-28T20:00:00.000Z',
    guest_count: 145,
    capacity: 200,
    budget: 50000,
    ticket_price: 500,
    currency: 'ETB',
    cover_image_url: '',
    gallery_images: [],
    ticket_types: [],
    status: 'draft',
    published_at: null,
    created_at: '2026-12-01T10:00:00.000Z',
    archived_at: null,
    ...overrides,
  };
}

function createServer() {
  const statements = [];
  let eventStatus = 'draft';
  let archivedAt = null;
  let hasLinkedBookings = false;
  let hasTicketBookings = false;
  let attendance = null;
  const database = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('AS total_events')) {
        return { rows: [{
          total_events: 4, published_events: 2, review_events: 1, attendees: 7,
          revenue_by_currency: { ETB: '1250.00' }, bookings: 2,
        }] };
      }
      if (sql.includes('COUNT(*) FILTER')) {
        return { rows: [{ upcoming: 2, ongoing: 1, completed: 3, drafts: 4, cancelled: 1, archived: 0 }] };
      }
      if (sql.includes('SELECT id, status, archived_at FROM events')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{ id: values[0], status: eventStatus, archived_at: archivedAt }],
        };
      }
      if (sql.includes('SELECT EXISTS (SELECT 1 FROM bookings')) {
        return { rows: [{ vendor_bookings: hasLinkedBookings, ticket_bookings: hasTicketBookings }] };
      }
      if (sql.includes('SELECT id, name, description, price, capacity, sales_start, sales_end, status')) {
        return { rows: [] };
      }
      if (sql.includes('SELECT id, name, description, price, capacity, sold_quantity, sales_start, sales_end, status')) {
        return { rows: [] };
      }
      if (sql.includes('SELECT id, name, price, capacity, sold_quantity, sales_start, sales_end, status')) {
        return { rows: [] };
      }
      if (sql.includes('COALESCE(SUM(capacity), 0)::int AS total')) return { rows: [{ total: 0 }] };
      if (sql.includes('SELECT tb.id, tb.booking_reference, tb.booking_status, e.status AS event_status')) {
        if (values[2] === 999) return { rows: [] };
        return { rows: [{
          id: values[1],
          booking_reference: 'EVT-TEST',
          booking_status: 'confirmed',
          event_status: 'active',
          checked_in_at: attendance?.checked_in_at || null,
          checked_out_at: attendance?.checked_out_at || null,
        }] };
      }
      if (sql.includes('INSERT INTO event_ticket_attendance')) {
        if (attendance?.checked_in_at) return { rows: [] };
        attendance = { checked_in_at: '2027-01-01T10:00:00.000Z', checked_out_at: null };
        return { rows: [attendance] };
      }
      if (sql.includes('UPDATE event_ticket_attendance')) {
        if (!attendance?.checked_in_at || attendance.checked_out_at) return { rows: [] };
        attendance.checked_out_at = '2027-01-01T12:00:00.000Z';
        return { rows: [{ ...attendance }] };
      }
      if (sql.includes("tb.booking_status = 'confirmed'") && sql.includes('attendee_name')) {
        return { rows: [{
          booking_reference: '=SUM(1+1)',
          attendee_name: 'Attendee',
          ticket_name: 'General Admission',
          quantity: 1,
          payment_status: 'paid',
          booking_status: 'confirmed',
          checked_in_at: attendance?.checked_in_at || null,
          checked_out_at: attendance?.checked_out_at || null,
        }] };
      }
      if (sql.includes('SELECT DISTINCT e.event_type')) return { rows: [{ event_type: 'Wedding' }] };
      if (sql.includes('SELECT COUNT(*)::int AS total FROM events')) return { rows: [{ total: 4 }] };
      if (sql.includes('booking_count') && sql.includes('WHERE e.id = $1 AND e.organizer_id = $2')) {
        return values[1] === 999 ? { rows: [] } : { rows: [providerEventRow({ booking_count: 2, booked_count: 7 })] };
      }
      if (sql.includes('booking_count')) return { rows: [providerEventRow({ booking_count: 2, booked_count: 7 })] };
      if (sql.includes('SELECT e.id') && sql.includes('FROM events e')) {
        return values[1] === 999 ? { rows: [] } : { rows: [providerEventRow({ status: eventStatus })] };
      }
      if (sql.includes('SELECT id, status, start_date, end_date, capacity, ticket_price, archived_at FROM events')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{
            id: values[0], status: eventStatus, start_date: '2027-12-28T15:00:00.000Z',
            end_date: null, capacity: 200, ticket_price: 500, archived_at: archivedAt,
          }],
        };
      }
      if (sql.includes('SELECT id, status, start_date, archived_at FROM events')) {
        return values[1] === 999 ? { rows: [] } : {
          rows: [{ id: values[0], status: eventStatus, start_date: '2027-12-28T15:00:00.000Z', archived_at: archivedAt }],
        };
      }
      if (sql.includes('SELECT id, title, status, archived_at FROM events')) {
        return values[1] === 999 ? { rows: [] } : { rows: [{ id: 8, title: 'Wedding Celebration', status: eventStatus, archived_at: archivedAt }] };
      }
      if (sql.includes('SELECT id FROM events')) return { rows: [{ id: values[0] }] };
      if (sql.includes('SELECT em.id')) return { rows: [{ id: values[0] }] };
      if (sql.includes('SELECT em.object_key')) return { rows: [{ object_key: 'event-media/8/image.jpg' }] };
      if (sql.includes('SELECT DISTINCT tb.customer_id')) return { rows: [{ customer_id: 21 }, { customer_id: 22 }] };
      if (sql.includes('INSERT INTO events')) return { rows: [providerEventRow({ id: 33, title: values[1] })] };
      if (sql.includes('INSERT INTO event_ticket_types')) return { rows: [] };
      if (sql.includes('UPDATE events') && sql.includes('RETURNING')) return { rows: [providerEventRow({ title: 'Updated event' })] };
      if (sql.includes('UPDATE events')) return { rows: [] };
      if (sql.includes('INSERT INTO event_history')) return { rows: [{ id: 1 }] };
      if (sql.includes('INSERT INTO event_media')) return { rows: [{ id: 44 }] };
      if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 90 }] };
      if (sql.includes('INSERT INTO notification_history')) return { rows: [{ id: 91 }] };
      if (sql.includes('FROM event_ticket_bookings tb') && sql.includes('attendee_name')) return { rows: [] };
      if (sql.includes('FROM event_ticket_bookings tb') && sql.includes('pending_orders')) {
        return { rows: [{ total: 0, paid_orders: 0, pending_orders: 0 }] };
      }
      if (sql.includes('FROM event_history h')) return { rows: [] };
      throw new Error(`Unexpected provider event query: ${sql}`);
    },
    async inTransaction(action) {
      return action(this);
    },
    getAttendance() { return attendance; },
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.platformUser = {
      id: Number(req.get('x-provider-id') || 17),
      role: req.get('x-test-role') || 'provider',
      is_organizer: true,
      permissions: req.get('x-no-permission') === 'true'
        ? []
        : ['events.view_own', 'events.create', 'events.manage_own', 'events.publish', 'events.unpublish'],
    };
    next();
  });
  app.use('/api/provider/events', createPostgresProviderEventsRouter({ database }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const server = app.listen(0, '127.0.0.1');
  return {
    server,
    statements,
    setEventStatus(value) { eventStatus = value; },
    setArchived(value) { archivedAt = value ? '2027-01-01T00:00:00.000Z' : null; },
    setLinkedBookings(value) { hasLinkedBookings = value; },
    setTicketBookings(value) { hasTicketBookings = value; },
  };
}

async function withServer(run) {
  const harness = createServer();
  await once(harness.server, 'listening');
  try {
    await run(`http://127.0.0.1:${harness.server.address().port}/api/provider/events`, harness);
  } finally {
    harness.server.close();
  }
}

function localDateTime(daysFromNow) {
  const date = new Date(Date.now() + daysFromNow * 86400000);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test('provider event listing applies filters, pagination, counts, and organizer ownership', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}?status=upcoming&search=wedding&category=Wedding&from=2027-12-01&to=2027-12-31&page=2&pageSize=5`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.counts, { upcoming: 2, ongoing: 1, completed: 3, drafts: 4, cancelled: 1, archived: 0 });
    assert.deepEqual(body.summary, {
      total_events: 4, published_events: 2, review_events: 1, attendees: 7,
      revenue_by_currency: { ETB: '1250.00' }, bookings: 2,
    });
    assert.equal(body.data[0].bookedCount, 7);
    assert.deepEqual(body.pagination, { page: 2, pageSize: 5, total: 4, totalPages: 1 });
    const list = statements.find(({ sql }) => sql.includes('booking_count'));
    assert.deepEqual(list.values, [17, '%wedding%', 'Wedding', '2027-12-01', '2027-12-31', 5, 5]);
    assert.match(list.sql, /e\.organizer_id = \$1/);
    for (const { sql } of statements) assert.doesNotMatch(sql, /\?/);
  });
});

test('provider can archive and restore eligible events without deleting history', async () => {
  await withServer(async (root, { statements, setArchived }) => {
    const archived = await fetch(`${root}/8`, { method: 'DELETE' });
    assert.equal(archived.status, 200);
    assert.deepEqual((await archived.json()).data, { id: 8, archived: true });
    assert.ok(statements.some(({ sql }) => sql.includes('SET archived_at = CURRENT_TIMESTAMP')));
    assert.ok(statements.some(({ sql }) => sql.includes("'event.archived'")));

    setArchived(true);
    const restored = await fetch(`${root}/8/restore`, { method: 'POST' });
    assert.equal(restored.status, 200);
    assert.deepEqual((await restored.json()).data, { id: 8, archived: false });
    assert.ok(statements.some(({ sql }) => sql.includes('SET archived_at = NULL')));
    assert.ok(statements.some(({ sql }) => sql.includes("'event.restored'")));
  });
});

test('provider archived view and sorting use only allowlisted order clauses', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}?status=archived&sort=newest`);
    assert.equal(response.status, 200);
    const list = statements.find(({ sql }) => sql.includes('booking_count'));
    assert.match(list.sql, /e\.archived_at IS NOT NULL/);
    assert.match(list.sql, /ORDER BY e\.created_at DESC, e\.id DESC/);
    assert.deepEqual(list.values, [17, 10, 0]);

    const invalid = await fetch(`${root}?sort=created_by_injection`);
    assert.equal(invalid.status, 400);
  });
});

test('provider cannot archive non-drafts, events with bookings, or events owned by another organizer', async () => {
  await withServer(async (root, { setEventStatus, setLinkedBookings, setTicketBookings }) => {
    setEventStatus('active');
    const active = await fetch(`${root}/8`, { method: 'DELETE' });
    assert.equal(active.status, 409);

    setEventStatus('draft');
    setLinkedBookings(true);
    const booked = await fetch(`${root}/8`, { method: 'DELETE' });
    assert.equal(booked.status, 409);

    setLinkedBookings(false);
    setTicketBookings(true);
    const ticketBooked = await fetch(`${root}/8`, { method: 'DELETE' });
    assert.equal(ticketBooked.status, 409);

    const notOwned = await fetch(`${root}/8`, {
      method: 'DELETE',
      headers: { 'x-provider-id': '999' },
    });
    assert.equal(notOwned.status, 404);
  });
});

test('provider event listing rejects malformed date filters and missing permissions', async () => {
  await withServer(async (root, { statements }) => {
    const invalid = await fetch(`${root}?from=2026-02-31`);
    assert.equal(invalid.status, 400);
    assert.equal(statements.length, 0);

    const denied = await fetch(root, { headers: { 'x-no-permission': 'true' } });
    assert.equal(denied.status, 403);
    assert.equal(statements.length, 0);
  });
});

test('provider can create future-dated draft events, while past starts are rejected', async () => {
  await withServer(async (root, { statements }) => {
    const payload = {
      title: 'Spring Wedding',
      type: 'Wedding',
      startDate: localDateTime(10),
      city: 'Addis Ababa',
      capacity: 200,
      ticketPrice: 500,
    };
    const past = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, startDate: '2020-01-01T10:00' }),
    });
    assert.equal(past.status, 400);
    assert.equal(statements.length, 0);

    const created = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    assert.equal(created.status, 201);
    const body = await created.json();
    assert.equal(body.data.id, 33);
    const insert = statements.find(({ sql }) => sql.includes('INSERT INTO events'));
    assert.match(insert.sql, /ticket_price/);
    assert.equal(insert.values[0], 17);
  });
});

test('provider can create multiple ticket types without exceeding event capacity', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Ticketed Conference',
        type: 'Conference',
        startDate: localDateTime(20),
        city: 'Addis Ababa',
        capacity: 200,
        ticketTypes: [
          { name: 'General Admission', price: 100, capacity: 150 },
          { name: 'VIP', price: 300, capacity: 50 },
        ],
      }),
    });
    assert.equal(response.status, 201);
    const ticketInserts = statements.filter(({ sql }) => sql.includes('INSERT INTO event_ticket_types'));
    assert.equal(ticketInserts.length, 2);
    const eventInsert = statements.find(({ sql }) => sql.includes('INSERT INTO events'));
    assert.equal(Number(eventInsert.values[11]), 100);
  });
});

test('provider event rejects ticket type inventory above event capacity without database writes', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(root, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Over capacity conference',
        type: 'Conference',
        startDate: localDateTime(20),
        city: 'Addis Ababa',
        capacity: 100,
        ticketTypes: [{ name: 'General Admission', price: 0, capacity: 101 }],
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(statements.length, 0);
  });
});

test('provider cannot read an event owned by another organizer', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`, { headers: { 'x-provider-id': '999' } });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Event not found.' });
    assert.deepEqual(statements[0].values, [8, 999]);
    assert.match(statements[0].sql, /e\.organizer_id = \$2/);
    assert.equal(statements.length, 1);
  });
});

test('provider event details return attendee, revenue, and history data only for owned events', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.data.event.ticketPrice, 500);
    assert.deepEqual(body.data.attendees, []);
    assert.equal(body.data.revenue.currency, 'ETB');
    assert.deepEqual(body.data.history, []);
    for (const { sql, values } of statements.slice(0, 4)) {
      assert.deepEqual(values, [8, 17]);
      assert.match(sql, /organizer_id = \$2/);
    }
  });
});

test('provider event submissions enter administrator review instead of publishing directly', async () => {
    await withServer(async (root, { statements }) => {
      const response = await fetch(`${root}/8/publish`, { method: 'POST' });
      assert.equal(response.status, 200);
      const update = statements.find(({ sql }) => sql.includes("status = 'pending_approval'"));
      assert.ok(update);
      assert.match(statements.find(({ sql }) => sql.includes('event.submitted_for_review')).sql, /pending_approval/);
    });
  });

test('provider attendance check-in and check-out are owner-scoped and reject duplicate transitions', async () => {
    await withServer(async (root, { statements }) => {
      const unauthorized = await fetch(`${root}/8/attendees/55/check-in`, {
        method: 'POST',
        headers: { 'x-provider-id': '999' },
      });
      assert.equal(unauthorized.status, 404);

      const checkedIn = await fetch(`${root}/8/attendees/55/check-in`, { method: 'POST' });
      assert.equal(checkedIn.status, 200);
      assert.equal((await checkedIn.json()).data.attendanceStatus, 'checked_in');

      const duplicate = await fetch(`${root}/8/attendees/55/check-in`, { method: 'POST' });
      assert.equal(duplicate.status, 409);

      const checkedOut = await fetch(`${root}/8/attendees/55/check-out`, { method: 'POST' });
      assert.equal(checkedOut.status, 200);
      assert.equal((await checkedOut.json()).data.attendanceStatus, 'checked_out');
      assert.ok(statements.some(({ values }) => values.includes('event.attendee.check_in')));
      assert.ok(statements.some(({ values }) => values.includes('event.attendee.check_out')));
      assert.ok(statements.every(({ sql }) => !sql.includes('?')));
    });
  });

test('mounted provider events route lists owned events and preserves authentication and RBAC', async () => {
    const providerToken = 'mounted-events-provider-session';
    const nonOrganizerToken = 'mounted-events-provider-without-events-capability';
    const customerToken = 'mounted-events-customer-session';
    const deniedPermissionToken = 'mounted-events-provider-without-view-permission';
    const statements = [];
    const identities = new Map([
      [hashToken(providerToken), {
        id: 17, role: 'provider', permission_keys: ['events.view_own'], is_organizer: true,
      }],
      [hashToken(nonOrganizerToken), {
        id: 18, role: 'provider', permission_keys: ['events.view_own'], is_organizer: false,
      }],
      [hashToken(customerToken), {
        id: 19, role: 'customer', permission_keys: ['events.view_own'], is_organizer: true,
      }],
      [hashToken(deniedPermissionToken), {
        id: 20, role: 'provider', permission_keys: [], is_organizer: true,
      }],
    ]);
    const database = {
      async query(sql, values = []) {
        statements.push({ sql, values });
        if (sql.includes("to_regclass('public.provider_role_migration_history')")) {
          return { rows: [{ history_table_exists: true }] };
        }
        if (sql.includes('FROM user_sessions s')) {
          const identity = identities.get(values[0]);
          return { rows: identity ? [{
            ...identity,
            full_name: 'Test account',
            email_verified: true,
            is_vendor: false,
          }] : [] };
        }
        if (sql.includes('COUNT(*) FILTER')) {
          return { rows: [{ upcoming: 0, ongoing: 0, completed: 0, drafts: 1, cancelled: 0, archived: 0 }] };
        }
        if (sql.includes('AS total_events')) {
          return { rows: [{
            total_events: 1,
            published_events: 0,
            review_events: 1,
            attendees: 0,
            revenue_by_currency: {},
            bookings: 0,
          }] };
        }
        if (sql.includes('SELECT COUNT(*)::int AS total FROM events e')) return { rows: [{ total: 1 }] };
        if (sql.includes('booking_count')) return { rows: [providerEventRow()] };
        if (sql.includes('SELECT DISTINCT e.event_type')) return { rows: [{ event_type: 'Wedding' }] };
        return { rows: [] };
      },
    };
    const app = createApp({ database, databaseDialect: 'postgres' });
    app.locals.platformSettingsCache = {
      values: { platform_status: 'open', maintenance_mode: false, maintenance_message: '' },
      expiresAt: Date.now() + 60_000,
    };
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/provider/events?status=all&search=&category=&from=&to=&sort=date_asc&page=1&pageSize=10`;
      const providerResponse = await fetch(url, {
        headers: { Cookie: `platform_session=${providerToken}` },
});
      assert.equal(providerResponse.status, 200, await providerResponse.clone().text());
      const body = await providerResponse.json();
      assert.equal(body.data.length, 1);
      assert.equal(body.data[0].id, 8);
      assert.deepEqual(body.categories, ['Wedding']);
      const eventList = statements.find(({ sql }) => sql.includes('booking_count'));
      assert.match(eventList.sql, /e\.organizer_id = \$1/);
      assert.equal(eventList.values[0], 17);

      const unauthenticated = await fetch(url);
      assert.equal(unauthenticated.status, 401);

      const customer = await fetch(url, {
        headers: { Cookie: `platform_session=${customerToken}` },
      });
      assert.equal(customer.status, 403);

      const missingCapability = await fetch(url, {
        headers: { Cookie: `platform_session=${nonOrganizerToken}` },
      });
      assert.equal(missingCapability.status, 403);

      const missingPermission = await fetch(url, {
        headers: { Cookie: `platform_session=${deniedPermissionToken}` },
      });
      assert.equal(missingPermission.status, 403);
    } finally {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
});

test('provider attendance CSV export is owner-scoped and protects spreadsheet formula cells', async () => {
    await withServer(async (root, { statements }) => {
      const response = await fetch(`${root}/8/attendees/export`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/csv/);
      const csv = await response.text();
      assert.match(csv, /"'=SUM\(1\+1\)"/);
      const query = statements.find(({ sql }) => sql.includes('tb.booking_reference') && sql.includes("tb.booking_status = 'confirmed'"));
      assert.deepEqual(query.values, [8, 17]);
      assert.match(query.sql, /e\.organizer_id = \$2/);
  });
});

test('provider cannot attach another organizer event image during an edit', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coverImageUrl: '/api/platform/events/999/media/2' }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'An event image does not belong to this event.' });
    assert.equal(statements.some(({ sql }) => sql.includes('UPDATE events SET')), false);
  });
});

test('provider edits and publishes only owned events with valid state and history', async () => {
  await withServer(async (root, { statements, setEventStatus }) => {
    const updated = await fetch(`${root}/8`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Updated event' }),
    });
    assert.equal(updated.status, 200);
    assert.equal((await updated.json()).data.title, 'Updated event');
    assert.match(statements.find(({ sql }) => sql.includes('UPDATE events SET')).sql, /WHERE id = \$2 AND organizer_id = \$3/);

    setEventStatus('active');
    const publish = await fetch(`${root}/8/publish`, { method: 'POST' });
    assert.equal(publish.status, 409);
  });
});

test('event cancellation records a reason and notifies the event ticket customers', async () => {
  await withServer(async (root, { statements }) => {
    const response = await fetch(`${root}/8/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Venue unavailable' }),
    });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(statements.filter(({ sql }) => sql.includes('INSERT INTO notifications')).length, 2);
    assert.equal(statements.filter(({ sql }) => sql.includes('INSERT INTO notification_history')).length, 2);
    const cancelHistory = statements.find(({ sql }) => sql.includes('event.cancelled'));
    assert.equal(cancelHistory.values[3], 'Venue unavailable');
    assert.match(statements.find(({ sql }) => sql.includes('UPDATE events SET status')).sql, /organizer_id = \$2/);
  });
});
