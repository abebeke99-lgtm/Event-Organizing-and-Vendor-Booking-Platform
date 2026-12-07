import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  formatOfficeAddress,
  getGoogleMapsEmbedUrl,
  getGoogleMapsLinks,
  getGoogleMapsRouteEmbedUrl,
  getGoogleMapsRouteUrl,
  getGoogleMapsSearchEmbedUrl,
  getOpenStreetMapEmbedUrl,
  isValidOfficeCoordinates,
  calculateRoadRoute,
  searchMapLocations,
} from '../src/officeLocationUtils.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const mapSource = await readFile(new URL('../src/components/GoogleOfficeMap.jsx', import.meta.url), 'utf8');
const directionsComponentSource = await readFile(new URL('../src/components/OfficeDirections.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const languageSource = await readFile(new URL('../src/language.js', import.meta.url), 'utf8');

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

test('configured HTTPS directions links are used only with valid office coordinates', () => {
  const configured = getGoogleMapsLinks({
    latitude: 9.03,
    longitude: 38.74,
    directions_url: 'https://maps.example.test/eventhub',
  });
  assert.equal(configured.directions, 'https://maps.example.test/eventhub');
  assert.match(getGoogleMapsLinks({
    latitude: 9.03,
    longitude: 38.74,
    directions_url: 'javascript:alert(1)',
  }).directions, /destination=9\.03%2C38\.74/);
  assert.equal(getGoogleMapsLinks({
    latitude: '',
    longitude: '',
    directions_url: 'https://maps.example.test/eventhub',
  }).directions, '');
});

test('Google Maps embed URL uses only valid configured coordinates', () => {
  assert.equal(
    getGoogleMapsEmbedUrl({ latitude: 10.25, longitude: -20.5 }),
    'https://www.google.com/maps?q=10.25%2C-20.5&z=16&output=embed',
  );
  assert.equal(getGoogleMapsEmbedUrl({ latitude: 91, longitude: 0 }), '');
  assert.equal(getGoogleMapsEmbedUrl({ latitude: null, longitude: null }), '');
});

test('OpenStreetMap embeds valid coordinates without an API key', () => {
  const url = new URL(getOpenStreetMapEmbedUrl({ latitude: 10.25, longitude: -20.5 }));
  assert.equal(url.origin, 'https://www.openstreetmap.org');
  assert.equal(url.pathname, '/export/embed.html');
  assert.equal(url.searchParams.get('layer'), 'mapnik');
  assert.equal(url.searchParams.get('marker'), '10.25,-20.5');
  assert.equal(getOpenStreetMapEmbedUrl({ latitude: 91, longitude: 0 }), '');
});

test('unconfigured contact map renders real neutral map tiles without a configured marker', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(contactPageSource, /<GoogleOfficeMap\s+location=\{officeLocation\}/);
  assert.match(contactPageSource, /searchEnabled/);
  assert.match(mapSource, /DEFAULT_UNCONFIGURED_MAP_VIEW/);
  assert.match(mapSource, /latitudeDelta: 5\.5/);
  assert.match(mapSource, /L\.tileLayer\('https:\/\/\{s\}\.tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png'/);
  assert.match(mapSource, /if \(configuredLocation && !searchOnly\)/);
  assert.doesNotMatch(mapSource, /createElement\('iframe'\)/);
});

test('configured office marker and selected search marker remain separate', () => {
  assert.match(mapSource, /L\.marker\(\[Number\(configuredLocation\.latitude\), Number\(configuredLocation\.longitude\)\]/);
  assert.match(mapSource, /if \(selectedSearchLocation\)\s*\{\s*L\.marker/);
  assert.match(mapSource, /icon: searchMarkerIcon/);
  assert.match(mapSource, /setSelectedSearchLocation\(\{/);
});

test('contact directions use configured coordinates and are absent when no office is configured', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.ok(contactPageSource.includes('getGoogleMapsLinks(officeLocation)'));
  assert.ok(contactPageSource.includes("directions: ''"));
  assert.ok(contactPageSource.includes('href={mapsLinks.directions}'));
  assert.ok(contactPageSource.includes('mapsLinks.directions &&'));
  assert.ok(contactPageSource.includes('<OfficeDirections') && contactPageSource.includes('officeLocation={officeLocation}') && contactPageSource.includes('route={directionsRoute}'));
  assert.ok(contactPageSource.includes('officeLocationConfigured ? () => setFullMapOpen(true) : undefined'));
  assert.equal(getGoogleMapsLinks(null).directions, '');
  assert.match(getGoogleMapsLinks({ latitude: 9.03, longitude: 38.74 }).directions, /destination=9\.03%2C38\.74/);
});

test('unconfigured contact map omits office placeholders and preserves admin configuration access', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(appSource, /mainRoleForRole\(user\?\.role\) === 'admin' && hasAdminPermission\(user, 'system\.settings\.manage'\)/);
  assert.match(contactPageSource, /<GoogleOfficeMap\s+location=\{officeLocation\}/);
  assert.match(contactPageSource, /officeLocationConfigured && \(officeName \|\| officeAddress\)/);
  assert.match(contactPageSource, /!officeLocationConfigured && canManageOfficeLocation/);
  assert.doesNotMatch(contactPageSource, /officeLocationNotConfiguredYet|contactLocationAdminNotice|locationNotSet|contact-directions-unavailable/);
  assert.match(mapSource, /attribution:.*OpenStreetMap contributors/);
  assert.match(stylesSource, /\.google-office-map-canvas \.leaflet-control-attribution/);
  assert.doesNotMatch(stylesSource, /\.google-office-map-attribution/);
  assert.doesNotMatch(languageSource, /officeLocationNotConfiguredYet|contactLocationAdminNotice|locationNotSet/);
});

test('admins can reach office settings from Contact and see saved configuration status', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.ok(contactPageSource.includes('canManageOfficeLocation &&') && contactPageSource.includes('adminPathForSlug(\'settings\')'));
  assert.match(appSource, /savedOfficeLocationConfigured = isValidOfficeCoordinates\(savedOfficeCoordinates\)/);
  assert.match(appSource, /officeLocationStatusMissingHelp/);
  assert.match(appSource, /officeLocationStatusInvalidHelp/);
  assert.match(languageSource, /officeLocationStatusMissingHelp:\s*"An administrator must provide the real office address and valid coordinates\./);
  assert.match(languageSource, /officeLocationStatusMissingHelp:\s*"አስተዳዳሪው/);
});

test('unconfigured map has no office marker and no directions link', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(mapSource, /if \(configuredLocation && !searchOnly\)/);
  assert.ok(contactPageSource.includes('officeLocationConfigured ? () => setFullMapOpen(true) : undefined'));
  assert.ok(contactPageSource.includes('mapsLinks.directions &&'));
  assert.doesNotMatch(contactPageSource, /contact-map-notice/);
});

test('contact details load from public support settings without the old empty-state copy', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(contactPageSource, /<a href=\{`mailto:\$\{contactInfo\.email\}`\}>\{contactInfo\.email\}<\/a>/);
  assert.match(contactPageSource, /<a href=\{`tel:\$\{phoneLink\}`\}>\{contactInfo\.phone\}<\/a>/);
  assert.doesNotMatch(contactPageSource, /noContactDetailsYet|contactDetailsEmptyDescription/);
});

test('system settings provide the anchored office form and persist the public contact fields', () => {
  assert.match(appSource, /id="general-section-office" role="tabpanel" aria-labelledby="general-section-tab-office"/);
  assert.match(appSource, /textField\('office_name', 'officeName'/);
  assert.match(appSource, /textField\('support_address', 'officeAddress'/);
  assert.match(appSource, /office_directions_url/);
  assert.match(appSource, /pattern="https:\/\/\.\*"\s+maxLength="500"/);
  assert.match(appSource, /textField\('support_email', 'supportEmail'/);
  assert.match(appSource, /name="support_phone"[\s\S]*?data-setting-key="support_phone"/);
  assert.match(appSource, /textField\('support_hours', 'supportHours'/);
  assert.match(appSource, /textField\('social_links', 'socialLinks'/);
  assert.match(appSource, /key\.includes\('office_latitude'\) \|\| key\.includes\('office_longitude'\)/);
  assert.match(appSource, /String\(settings\[key\] \?\? ''\)\.trim\(\) \? Number\(settings\[key\]\) : ''/);
  assert.match(appSource, /function clearOfficeLocation\(\)/);
  assert.match(appSource, /async function saveOfficeLocationSettings\(\)/);
  assert.match(appSource, /latitude: Number\(coordinates\.latitudeText\),\s+longitude: Number\(coordinates\.longitudeText\)/);
  assert.match(appSource, /function validateOfficeCoordinates\(requireCoordinates = false\)/);
  assert.match(appSource, /validateOfficeCoordinates\(true\)/);
  assert.match(appSource, /officeLocationDirty/);
  assert.match(appSource, /savedSettings\?\.support_address \|\| 'Address not recorded'/);
  assert.match(appSource, /onClick=\{saveOfficeLocationSettings\}/);
  assert.match(languageSource, /saveOfficeLocation:\s*"Save office location"/);
  assert.match(languageSource, /saveOfficeLocation:\s*"የቢሮ አድራሻን አስቀምጥ"/);
});

test('OpenStreetMap attribution and zoom controls are provided by Leaflet', () => {
  assert.match(mapSource, /attribution: '&copy; <a href="https:\/\/www\.openstreetmap\.org\/copyright">OpenStreetMap contributors<\/a>'/);
  assert.match(mapSource, /L\.control\.zoom\(\{ position: 'bottomleft' \}\)\.addTo\(map\)/);
  assert.match(stylesSource, /\.google-office-map-canvas \.leaflet-control-attribution/);
  assert.match(mapSource, /google-office-map-loading/);
  assert.match(stylesSource, /\.contact-page \.google-office-map-loading\{[^}]*pointer-events:none/);
  assert.doesNotMatch(mapSource, /createElement\('iframe'\)/);
});

test('map location search uses the contact API proxy and supports result selection', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: new URL(url), options });
    return {
      ok: true,
      async json() {
        return {
          success: true,
          data: {
            results: [{
              name: 'Gondar',
              address: 'Gondar, Amhara, Ethiopia',
              latitude: 12.6,
              longitude: 37.47,
              zoom: 11,
              type: 'city',
            }],
          },
        };
      },
    };
  };

  try {
    const results = await searchMapLocations('Gondar', undefined, 'am');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, '/api/contact/locations/search');
    assert.equal(requests[0].url.searchParams.get('q'), 'Gondar');
    assert.equal(requests[0].options.headers['Accept-Language'], 'am');
    assert.deepEqual(results[0], {
      name: 'Gondar',
      address: 'Gondar, Amhara, Ethiopia',
      latitude: 12.6,
      longitude: 37.47,
      zoom: 11,
      type: 'city',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.match(languageSource, /contactMapSearchPlaceholder:\s*"Search a location\.\.\."/);
  assert.match(languageSource, /contactMapSearchPlaceholder:\s*"ቦታ ይፈልጉ\.\.\."/);
  assert.match(mapSource, /onClick=\{\(\) => selectLocation\(result\)\}/);
});

test('contact form and map remain responsive without horizontal overflow styles', () => {
  assert.match(stylesSource, /\.contact-page \.contact-grid\{\s*display:grid/);
  assert.match(stylesSource, /\.contact-page \.contact-form-grid\{\s*display:grid;\s*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(stylesSource, /\.contact-page \.google-office-map\{[^}]*height:320px;[^}]*min-height:300px/);
  assert.match(stylesSource, /@media\(max-width:760px\)\{[\s\S]*\.contact-page \.contact-grid\{grid-template-columns:1fr\}/);
  assert.match(stylesSource, /@media\(max-width:560px\)\{[\s\S]*\.contact-page \.contact-form-grid\{grid-template-columns:1fr\}/);
});

test('contact details render and cards stack below tablet widths', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(contactPageSource, /<div className="contact-details-body">/);
  assert.doesNotMatch(contactPageSource, /contact-empty-state|noContactDetailsYet/);
  assert.match(stylesSource, /\.contact-page \.contact-grid\{\s*display:grid/);
  assert.match(stylesSource, /@media\(max-width:760px\)\{[\s\S]*\.contact-page \.contact-grid\{grid-template-columns:1fr\}/);
});

test('contact form has only the required fields and no subject UI', () => {
  const contactPageSource = appSource.slice(
    appSource.indexOf('function ContactPage'),
    appSource.indexOf('function AuthHomeLink'),
  );
  assert.match(contactPageSource, /name="full_name"/);
  assert.match(contactPageSource, /name="email"/);
  assert.match(contactPageSource, /name="phone"/);
  assert.match(contactPageSource, /name="message"/);
  assert.doesNotMatch(contactPageSource, /name="subject"|errors\.subject|updateValue\('subject'/);
  assert.match(contactPageSource, /<div className="contact-form-grid">[\s\S]*name="full_name"[\s\S]*name="email"[\s\S]*name="phone"/);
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

test('external Google Maps routes use selected origin, configured office, and travel mode', () => {
  const origin = { latitude: 8.99, longitude: 38.78 };
  const destination = { latitude: 9.03, longitude: 38.74 };
  const url = new URL(getGoogleMapsRouteUrl(origin, destination, 'cycling'));
  assert.equal(url.origin, 'https://www.google.com');
  assert.equal(url.pathname, '/maps/dir/');
  assert.equal(url.searchParams.get('origin'), '8.99,38.78');
  assert.equal(url.searchParams.get('destination'), '9.03,38.74');
  assert.equal(url.searchParams.get('travelmode'), 'bicycling');
  assert.equal(getGoogleMapsRouteUrl(origin, { latitude: null, longitude: null }), '');
  assert.equal(getGoogleMapsRouteUrl(origin, destination, 'flying'), '');
});

test('road-route helper posts selected coordinates and validates returned geometry', async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: new URL(url), options });
    return {
      ok: true,
      async json() {
        return {
          success: true,
          data: {
            route: {
              distanceMeters: 12_500,
              durationSeconds: 1_800,
              coordinates: [[8.99, 38.78], [9.03, 38.74]],
            },
          },
        };
      },
    };
  };
  const request = {
    origin: { latitude: 8.99, longitude: 38.78 },
    destination: { latitude: 9.03, longitude: 38.74 },
    mode: 'walking',
  };

  try {
    assert.deepEqual(await calculateRoadRoute(request, undefined, 'am'), {
      distanceMeters: 12_500,
      durationSeconds: 1_800,
      coordinates: [[8.99, 38.78], [9.03, 38.74]],
    });
    assert.equal(requests[0].url.pathname, '/api/contact/directions/route');
    assert.equal(requests[0].options.method, 'POST');
    assert.equal(requests[0].options.headers['Accept-Language'], 'am');
    assert.deepEqual(JSON.parse(requests[0].options.body), {
      origin: request.origin,
      mode: request.mode,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('directions UI exposes real routing and displays the route summary and map line', () => {
  assert.match(directionsComponentSource, /contactDirectionsCalculate/);
  assert.match(directionsComponentSource, /contactDirectionsDistance/);
  assert.match(mapSource, /L\.polyline\(route\.coordinates/);
  assert.match(mapSource, /map\.fitBounds\(routeLine\.getBounds\(\)/);
  assert.match(languageSource, /contactDirectionsDriving:\s*"Driving"/);
  assert.match(languageSource, /contactDirectionsWalking:\s*"Walking"/);
  assert.match(languageSource, /contactDirectionsCycling:\s*"Cycling"/);
  assert.match(languageSource, /contactDirectionsDriving:\s*"በመኪና"/);
  assert.match(languageSource, /contactDirectionsWalking:\s*"በእግር"/);
  assert.match(languageSource, /contactDirectionsCycling:\s*"በብስክሌት"/);
});

