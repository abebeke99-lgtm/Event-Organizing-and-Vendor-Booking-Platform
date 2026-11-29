import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { test } from 'node:test';
import {
  createPostgresAdminOfficeLocationRouter,
  createPublicOfficeLocationRouter,
  createPublicLocationSearchRouter,
} from '../src/routes/officeLocation.js';

function createDatabase({ failRead = false, failAudit = false } = {}) {
  const state = { location: null, audits: [] };

  function makeExecutor(target) {
    return {
      async query(sql, values = []) {
        if (sql.includes('FROM eventhub_office_location')) {
          if (failRead) throw Object.assign(new Error('database connection failure'), { code: '08006' });
          if (sql.includes('is_published = TRUE') && !target.location?.is_published) {
            return { rows: [] };
          }
          if (!target.location) return { rows: [] };
          const publicLocation = {
            office_name: target.location.office_name,
            country: target.location.country,
            region: target.location.region,
            city: target.location.city,
            district: target.location.district,
            street_address: target.location.street_address,
            building_name: target.location.building_name,
            latitude: target.location.latitude,
            longitude: target.location.longitude,
            google_maps_url: target.location.google_maps_url,
          };
          return {
            rows: [sql.includes('is_published = TRUE')
              ? publicLocation
              : { ...publicLocation, is_published: target.location.is_published, updated_at: target.location.updated_at }],
          };
        }
        if (sql.startsWith('INSERT INTO eventhub_office_location')) {
          const [
            office_name, country, region, city, district, street_address, building_name,
            latitude, longitude, google_maps_url, is_published, updated_by,
          ] = values;
          target.location = {
            office_name, country, region, city, district, street_address, building_name,
            latitude, longitude, google_maps_url, is_published, updated_by,
            updated_at: new Date().toISOString(),
          };
          return { rows: [{ ...target.location }] };
        }
        if (sql.startsWith('INSERT INTO audit_logs')) {
          if (failAudit) throw new Error('audit persistence failure');
          target.audits.push(values);
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL in test: ${sql}`);
      },
    };
  }

  const database = {
    ...makeExecutor(state),
    async inTransaction(work) {
      const transactionState = {
        location: state.location ? { ...state.location } : null,
        audits: [...state.audits],
      };
      const result = await work(makeExecutor(transactionState));
      state.location = transactionState.location;
      state.audits = transactionState.audits;
      return result;
    },
  };
  return { database, state };
}

async function createServer(database, permissions = ['system.settings.manage']) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.admin = { id: 41 };
    req.user = { permissions };
    next();
  });
  app.use('/api/contact/location', createPublicOfficeLocationRouter({ database }));
  app.use('/api/contact/location/search', createPublicLocationSearchRouter());
  app.use('/api/admin/location', createPostgresAdminOfficeLocationRouter({ database }));
  app.use((_error, _req, res, _next) => res.status(500).json({ error: 'Internal Server Error' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    server,
    publicUrl: `http://127.0.0.1:${server.address().port}/api/contact/location`,
    searchUrl: `http://127.0.0.1:${server.address().port}/api/contact/location/search`,
    adminUrl: `http://127.0.0.1:${server.address().port}/api/admin/location`,
  };
}

const validLocation = {
  office_name: 'EventHub Office',
  country: 'Example Country',
  region: 'Example Region',
  city: 'Example City',
  district: 'Central District',
  street_address: '1 Example Street',
  building_name: '',
  latitude: 10.25,
  longitude: -20.5,
  google_maps_url: '',
  is_published: true,
};

function closeServer(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test('public office location stays hidden until an administrator publishes it', async (context) => {
  const { database, state } = createDatabase();
  const { server, publicUrl, adminUrl } = await createServer(database);
  context.after(() => closeServer(server));

  assert.equal((await fetch(publicUrl)).status, 200);
  assert.equal((await (await fetch(publicUrl)).json()).data, null);
  const saved = await fetch(adminUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validLocation),
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).data.latitude, 10.25);
  assert.equal(state.audits.length, 1);

  const published = await (await fetch(publicUrl)).json();
  assert.equal(published.data.longitude, -20.5);
  assert.equal(Object.hasOwn(published.data, 'updated_by'), false);
  assert.equal(Object.hasOwn(published.data, 'is_published'), false);
});

test('office location updates require the settings permission and valid input', async (context) => {
  const { database, state } = createDatabase();
  const allowed = await createServer(database);
  const denied = await createServer(database, []);
  context.after(async () => Promise.all([closeServer(allowed.server), closeServer(denied.server)]));

  const deniedResponse = await fetch(denied.adminUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validLocation),
  });
  assert.equal(deniedResponse.status, 403);

  for (const invalid of [
    { ...validLocation, latitude: 90.01 },
    { ...validLocation, longitude: '' },
    { ...validLocation, google_maps_url: 'https://maps.example.invalid/location' },
  ]) {
    const response = await fetch(allowed.adminUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invalid),
    });
    assert.equal(response.status, 400);
  }
  assert.equal(state.location, null);
});

test('database and audit failures return generic errors without partial location updates', async (context) => {
  const readFailure = await createServer(createDatabase({ failRead: true }).database);
  const failingAuditDatabase = createDatabase({ failAudit: true });
  const auditFailure = await createServer(failingAuditDatabase.database);
  context.after(async () => Promise.all([closeServer(readFailure.server), closeServer(auditFailure.server)]));

  const readResponse = await fetch(readFailure.publicUrl);
  assert.equal(readResponse.status, 503);
  assert.equal((await readResponse.json()).code, 'LOCATION_DATABASE_UNAVAILABLE');

  const writeResponse = await fetch(auditFailure.adminUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(validLocation),
  });
  assert.equal(writeResponse.status, 500);
  assert.equal(failingAuditDatabase.state.location, null);
});

test('public location search validates input and safely handles provider responses', async (context) => {
  const { database } = createDatabase();
  const { server, searchUrl } = await createServer(database);
  context.after(() => closeServer(server));

  const emptyResponse = await fetch(`${searchUrl}?q=%20`);
  assert.equal(emptyResponse.status, 400);
  assert.equal((await emptyResponse.json()).code, 'INVALID_LOCATION_SEARCH');

  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://nominatim.openstreetmap.org/')) {
      return {
        ok: true,
        async json() {
          return [{
            name: 'Gondar',
            display_name: 'Gondar, Amhara Region, Ethiopia',
            lat: '12.6087',
            lon: '37.4651',
            type: 'city',
          }];
        },
      };
    }
    return nativeFetch(url);
  };

  try {
    const validResponse = await fetch(`${searchUrl}?q=${encodeURIComponent('Gondar')}`);
    assert.equal(validResponse.status, 200);
    const body = await validResponse.json();
    assert.equal(body.data[0].name, 'Gondar');
    assert.equal(body.data[0].latitude, 12.6087);
  } finally {
    globalThis.fetch = nativeFetch;
  }

  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://nominatim.openstreetmap.org/')) {
      throw new Error('provider unreachable');
    }
    return nativeFetch(url);
  };
  try {
    const unavailableResponse = await fetch(`${searchUrl}?q=${encodeURIComponent('Gondar')}`);
    assert.equal(unavailableResponse.status, 503);
    assert.equal((await unavailableResponse.json()).code, 'LOCATION_PROVIDER_UNAVAILABLE');
  } finally {
    globalThis.fetch = nativeFetch;
  }
});
