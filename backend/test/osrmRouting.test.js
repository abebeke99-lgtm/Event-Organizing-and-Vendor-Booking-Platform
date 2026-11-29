import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOsrmRouting } from '../src/lib/osrmRouting.js';

const routeRequest = {
  origin: { latitude: 8.99, longitude: 38.78 },
  destination: { latitude: 9.03, longitude: 38.74 },
};

test('OSRM routing maps supported travel modes to real routing profiles', async () => {
  const requests = [];
  const calculateRoute = createOsrmRouting({
    fetchImpl: async (url, options) => {
      requests.push({ url: new URL(url), options });
      return {
        ok: true,
        async json() {
          return {
            code: 'Ok',
            routes: [{
              distance: 12_500,
              duration: 1_800,
              geometry: { coordinates: [[38.78, 8.99], [38.74, 9.03]] },
            }],
          };
        },
      };
    },
  });

  for (const [mode, service, profile] of [
    ['driving', 'routed-car', 'driving'],
    ['walking', 'routed-foot', 'foot'],
    ['cycling', 'routed-bike', 'bike'],
  ]) {
    const result = await calculateRoute({ ...routeRequest, mode });
    assert.deepEqual(result, {
      distanceMeters: 12_500,
      durationSeconds: 1_800,
      coordinates: [[8.99, 38.78], [9.03, 38.74]],
    });
    const request = requests.at(-1);
    assert.equal(request.url.pathname, `/${service}/route/v1/${profile}/38.78,8.99;38.74,9.03`);
    assert.equal(request.url.searchParams.get('geometries'), 'geojson');
    assert.equal(request.options.headers['User-Agent'], 'EventHub Contact Page/1.0 (OSRM directions)');
  }
});

test('OSRM routing rejects invalid coordinates and reports no-route responses', async () => {
  const calculateRoute = createOsrmRouting({
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { code: 'NoRoute', routes: [] };
      },
    }),
  });

  await assert.rejects(
    calculateRoute({
      ...routeRequest,
      origin: { latitude: 91, longitude: 38.78 },
      mode: 'driving',
    }),
    { code: 'INVALID_COORDINATES' },
  );
  await assert.rejects(
    calculateRoute({ ...routeRequest, mode: 'walking' }),
    { code: 'NO_ROUTE' },
  );
});

test('OSRM routing rejects insecure or credential-bearing service URLs', () => {
  assert.throws(() => createOsrmRouting({ baseUrl: 'http://routing.example.test' }), /HTTPS/);
  assert.throws(() => createOsrmRouting({ baseUrl: 'https://user:pass@routing.example.test' }), /HTTPS/);
});
