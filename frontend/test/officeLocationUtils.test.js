import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  formatOfficeAddress,
  getGoogleMapsEmbedUrl,
  getGoogleMapsLinks,
  getGoogleMapsRouteEmbedUrl,
  getGoogleMapsSearchEmbedUrl,
  isValidOfficeCoordinates,
} from '../src/officeLocationUtils.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');

test('office location coordinates must be present and within geographic bounds', () => {
  assert.equal(isValidOfficeCoordinates({ latitude: '', longitude: '' }), false);
  assert.equal(isValidOfficeCoordinates({ latitude: 90.01, longitude: 0 }), false);
  assert.equal(isValidOfficeCoordinates({ latitude: 0, longitude: -180.01 }), false);
  assert.equal(isValidOfficeCoordinates({ latitude: '0', longitude: '0' }), true);
});

test('office address formatting omits blank parts without changing configured details', () => {
  assert.equal(formatOfficeAddress({
    street_address: 'Main Street',
    building_name: '',
    district: 'Central District',
    city: 'Sample City',
    region: '',
    country: 'Example Country',
  }), 'Main Street, Central District, Sample City, Example Country');
});

test('Google Maps navigation targets the configured office coordinates', () => {
  const links = getGoogleMapsLinks({
    latitude: 10.25,
    longitude: -20.5,
    google_maps_url: 'https://www.google.com/maps/search/?api=1&query=1,2',
  });
  assert.match(links.view, /query=10%2C20.5|query=10\.25%2C-20\.5/);
  assert.match(links.directions, /destination=10\.25%2C-20\.5/);
  assert.deepEqual(getGoogleMapsLinks({ latitude: '', longitude: '' }), { view: '', directions: '' });
});

test('Google Maps embed URL uses only valid configured coordinates', () => {
  assert.equal(
    getGoogleMapsEmbedUrl({ latitude: 10.25, longitude: -20.5 }),
    'https://www.google.com/maps?q=10.25%2C-20.5&z=16&output=embed',
  );
  assert.equal(getGoogleMapsEmbedUrl({ latitude: 91, longitude: 0 }), '');
  assert.equal(getGoogleMapsEmbedUrl({ latitude: null, longitude: null }), '');
});

test('unconfigured contact map does not fabricate a registered office', () => {
  assert.match(appSource, /const fallbackMapQuery = String\(mapSearch \|\| 'Ethiopia'\)/);
  assert.doesNotMatch(appSource, /officeLocation\?\.office_name \|\| t\('eventhubOfficeName'\)/);
  assert.doesNotMatch(appSource, /officeLocation-address-needed/);
  assert.match(appSource, /officeLocation && <div className="contact-location-details"/);
});

test('embedded search and route URLs stay within Google Maps embeds', () => {
  assert.equal(
    getGoogleMapsSearchEmbedUrl('Gondar'),
    'https://www.google.com/maps?q=Gondar&z=16&output=embed',
  );
  assert.equal(getGoogleMapsSearchEmbedUrl(''), '');
  assert.equal(
    getGoogleMapsRouteEmbedUrl(
      '11.5936,37.3908',
      { latitude: 9.005401, longitude: 38.763611 },
      'walking',
    ),
    'https://www.google.com/maps?saddr=11.5936%2C37.3908&daddr=9.005401%2C38.763611&dirflg=w&output=embed',
  );
  assert.equal(
    getGoogleMapsRouteEmbedUrl('', { latitude: 9.005401, longitude: 38.763611 }),
    '',
  );
});

