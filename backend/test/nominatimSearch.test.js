import test from 'node:test';
import assert from 'node:assert/strict';
import { createNominatimSearch } from '../src/lib/nominatimSearch.js';

test('Nominatim search normalizes and caches results and spaces upstream requests', async () => {
  let now = 10_000;
  const requests = [];
  const entries = Array.from({ length: 7 }, (_, index) => ({
    name: `Place ${index + 1}`,
    display_name: `Place ${index + 1}, Ethiopia`,
    lat: String(9 + index),
    lon: '38.74',
    boundingbox: ['8.99', '9.01', '38.73', '38.75'],
    type: 'city',
  }));
  const search = createNominatimSearch({
    endpoint: 'https://nominatim.example.test/search',
    now: () => now,
    wait: async (milliseconds) => { now += milliseconds; },
    fetchImpl: async (url, options) => {
      requests.push({ url: new URL(url), options, at: now });
      return { ok: true, json: async () => entries };
    },
  });

  const firstResults = await search('  Addis Ababa ', 'am');
  assert.equal(firstResults.length, 6);
  assert.equal(firstResults[0].latitude, 9);
  assert.equal(firstResults[0].longitude, 38.74);
  assert.equal(firstResults[0].zoom, 14);
  assert.equal(requests[0].url.searchParams.get('q'), 'Addis Ababa');
  assert.equal(requests[0].options.headers['Accept-Language'], 'am');
  assert.match(requests[0].options.headers['User-Agent'], /^EventHub Contact Page/);

  await search('addis ababa', 'am');
  assert.equal(requests.length, 1, 'repeated searches should use the result cache');

  await search('Bole Road', 'am');
  assert.equal(requests.length, 2);
  assert.ok(requests[1].at - requests[0].at >= 1000, 'upstream requests must be at least one second apart');
});

test('Nominatim search rejects upstream failures instead of returning empty results', async () => {
  const search = createNominatimSearch({
    endpoint: 'https://nominatim.example.test/search',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });

  await assert.rejects(search('Gondar'), /Nominatim location search failed \(503\)/);
});
