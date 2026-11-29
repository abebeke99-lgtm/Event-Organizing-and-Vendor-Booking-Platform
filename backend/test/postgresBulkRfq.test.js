import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { hashToken } from '../src/lib/security.js';

const sessionToken = 'bulk-rfq-organizer-session';
const organizerId = 44;
const eventId = 51;
const eventDate = new Date(Date.now() + (30 * 24 * 60 * 60 * 1000));
const services = [
  { id: 12, title: 'Photography', currency: 'ETB', vendor_id: 8, vendor_user_id: 80 },
  { id: 13, title: 'Catering', currency: 'ETB', vendor_id: 9, vendor_user_id: 90 },
];
const quotations = [];
const writes = [];
let eventOwnerId = organizerId;
let nextQuotationId = 1;
let role = 'provider';

const database = {
  dialect: 'postgres',
  async query(sql, values = []) {
    if (sql.includes('FROM system_settings')) return { rows: [] };
    if (sql.includes('FROM user_sessions s')) {
      return {
        rows: values[0] === hashToken(sessionToken) ? [{
          id: organizerId,
          full_name: 'Event Organizer',
          email: 'organizer@example.test',
          phone: '+251986481821',
          preferred_language: 'en',
          status: 'active',
          role,
          is_organizer: true,
          is_vendor: false,
          permission_keys: [],
        }] : [],
      };
    }
    if (sql.startsWith('SELECT id, organizer_id, title, event_type, city, venue, start_date')) {
      return {
        rows: eventOwnerId === organizerId ? [{
          id: eventId,
          organizer_id: eventOwnerId,
          title: 'Garden Wedding',
          event_type: 'wedding',
          city: 'Addis Ababa',
          venue: 'Garden Hall',
          start_date: eventDate,
          guest_count: 120,
          budget: '450000.00',
          status: 'active',
        }] : [],
      };
    }
    if (sql.includes('pg_advisory_xact_lock')) return { rows: [{}], rowCount: 1 };
    if (sql.startsWith('SELECT id, request_key, customer_id, event_id, service_id, vendor_id')) {
      const requestPrefix = values[0].slice(0, -1);
      return { rows: quotations.filter((quote) => quote.request_key.startsWith(requestPrefix)) };
    }
    if (sql.startsWith('SELECT s.id, s.title, s.currency, s.vendor_id')) {
      const serviceIds = new Set(values[0].map(Number));
      return { rows: services.filter((service) => serviceIds.has(service.id)) };
    }
    if (sql.startsWith('INSERT INTO quotations')) {
      const [
        vendorId, customerId, requestedEventId, serviceId, requestKey, eventTitle,
        requestedDate, requestedLocation, guestCount, budget, eventType, phone,
        message, serviceDescription, currency,
      ] = values;
      const quote = {
        id: nextQuotationId++,
        vendor_id: vendorId,
        customer_id: customerId,
        event_id: requestedEventId,
        service_id: serviceId,
        request_key: requestKey,
        requested_event_name: eventTitle,
        requested_date: requestedDate,
        requested_location: requestedLocation,
        guest_count: guestCount,
        budget,
        requested_event_type: eventType,
        requested_phone: phone,
        request_message: message,
        service_description: serviceDescription,
        currency,
        status: 'draft',
      };
      quotations.push(quote);
      writes.push({ kind: 'quote', quote });
      return { rows: [{ id: quote.id }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO notifications')) {
      writes.push({ kind: 'notification', values });
      return { rows: [{ id: writes.length }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO notification_history')) {
      writes.push({ kind: 'notification-history', values });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO audit_logs')) {
      writes.push({ kind: 'audit', values });
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  },
  async inTransaction(work) {
    return work(this);
  },
};

const app = createApp({ database, databaseDialect: 'postgres' });
const server = app.listen(0, '127.0.0.1');
let baseUrl;

before(async () => {
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
    server.closeAllConnections();
  });
});

function sendBulkRfq(body = {}) {
  return fetch(`${baseUrl}/api/platform/events/${eventId}/bulk-rfq`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: `platform_session=${sessionToken}`,
    },
    body: JSON.stringify({
      serviceIds: [12, 13],
      requestKey: '8b8874a0-88cc-42dd-9b56-1c70ce7835c1',
      message: 'Please provide your best package.',
      ...body,
    }),
    signal: AbortSignal.timeout(8000),
  });
}

test('bulk RFQ creates an owner-scoped quote and notification per selected service', async () => {
  const response = await sendBulkRfq();
  const body = await response.json();

  assert.equal(response.status, 201, JSON.stringify(body));
  assert.equal(body.data.quotations.length, 2);
  assert.deepEqual(body.data.quotations.map((quote) => quote.serviceId), [12, 13]);
  assert.deepEqual(quotations.map((quote) => quote.requested_event_name), ['Garden Wedding', 'Garden Wedding']);
  assert.deepEqual(quotations.map((quote) => quote.requested_location), ['Garden Hall', 'Garden Hall']);
  assert.equal(writes.filter(({ kind }) => kind === 'notification').length, 2);
  assert.equal(writes.filter(({ kind }) => kind === 'audit').length, 1);
});

test('bulk RFQ retries with the same key return the original quotes without duplicate writes', async () => {
  const quoteCount = quotations.length;
  const notificationCount = writes.filter(({ kind }) => kind === 'notification').length;
  const response = await sendBulkRfq();
  const body = await response.json();

  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.data.duplicate, true);
  assert.equal(body.data.quotations.length, 2);
  assert.equal(quotations.length, quoteCount);
  assert.equal(writes.filter(({ kind }) => kind === 'notification').length, notificationCount);
});

test('bulk RFQ rejects reusing a request key for a different service selection', async () => {
  const quoteCount = quotations.length;
  const response = await sendBulkRfq({
    serviceIds: [12],
  });

  assert.equal(response.status, 409);
  assert.equal(quotations.length, quoteCount);
});

test('bulk RFQ rejects non-owned events and unavailable services without creating partial quotes', async () => {
  const quoteCount = quotations.length;
  eventOwnerId = organizerId + 1;
  const notOwned = await sendBulkRfq({
    requestKey: '5b8874a0-88cc-42dd-9b56-1c70ce7835c1',
  });
  assert.equal(notOwned.status, 404);
  eventOwnerId = organizerId;

  const unavailableService = await sendBulkRfq({
    serviceIds: [12, 999],
    requestKey: '6b8874a0-88cc-42dd-9b56-1c70ce7835c1',
  });
  assert.equal(unavailableService.status, 404);
  assert.equal(quotations.length, quoteCount);
});

test('bulk RFQ is restricted to organizers and rejects duplicate service selections', async () => {
  role = 'customer';
  const forbidden = await sendBulkRfq({
    requestKey: '7b8874a0-88cc-42dd-9b56-1c70ce7835c1',
  });
  role = 'organizer';
  assert.equal(forbidden.status, 403);

  const duplicate = await sendBulkRfq({
    serviceIds: [12, 12],
    requestKey: '9b8874a0-88cc-42dd-9b56-1c70ce7835c1',
  });
  assert.equal(duplicate.status, 400);
});
