export function isValidOfficeCoordinates(location) {
  const toCoordinate = (value) => {
    if (typeof value === 'number') return value;
    if (typeof value !== 'string' || !value.trim()) return NaN;
    return Number(value);
  };
  const latitude = toCoordinate(location?.latitude);
  const longitude = toCoordinate(location?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

export function formatOfficeAddress(location) {
  return [
    location?.street_address,
    location?.building_name,
    location?.district,
    location?.city,
    location?.region,
    location?.country,
  ].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
}

export function getOfficeCoordinateQuery(location) {
  if (!isValidOfficeCoordinates(location)) return '';
  return `${Number(location.latitude)},${Number(location.longitude)}`;
}

export function getGoogleMapsEmbedUrl(location) {
  const query = getOfficeCoordinateQuery(location);
  if (!query) return '';
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=16&output=embed`;
}

export function getGoogleMapsLinks(location) {
  const query = getOfficeCoordinateQuery(location);
  if (!query) return { view: '', directions: '' };
  let directions = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`;
  if (typeof location.directions_url === 'string' && location.directions_url.length <= 500) {
    try {
      const configuredUrl = new URL(location.directions_url);
      if (configuredUrl.protocol === 'https:' && configuredUrl.hostname
        && !configuredUrl.username && !configuredUrl.password) {
        directions = configuredUrl.href;
      }
    } catch {
      // Ignore invalid public configuration and retain the coordinate-based URL.
    }
  }

  return {
    view: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    directions,
  };
}

export function getGoogleMapsSearchEmbedUrl(locationQuery) {
  const query = String(locationQuery || '').trim();
  return query ? `https://www.google.com/maps?q=${encodeURIComponent(query)}&z=16&output=embed` : '';
}

export function getGoogleMapsRouteEmbedUrl(origin, destination, travelMode = 'driving') {
  const from = String(origin || '').trim();
  if (!from || !isValidOfficeCoordinates(destination)) return '';
  const to = getOfficeCoordinateQuery(destination);
  const dirFlags = {
    driving: 'd',
    walking: 'w',
    cycling: 'b',
  };
  return `https://www.google.com/maps?saddr=${encodeURIComponent(from)}&daddr=${encodeURIComponent(to)}&dirflg=${dirFlags[travelMode] || 'd'}&output=embed`;
}

export function getGoogleMapsRouteUrl(origin, destination, travelMode = 'driving') {
  if (!isValidOfficeCoordinates(origin) || !isValidOfficeCoordinates(destination)) return '';
  const supportedModes = {
    driving: 'driving',
    walking: 'walking',
    cycling: 'bicycling',
  };
  if (!supportedModes[travelMode]) return '';

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('origin', `${Number(origin.latitude)},${Number(origin.longitude)}`);
  url.searchParams.set('destination', `${Number(destination.latitude)},${Number(destination.longitude)}`);
  url.searchParams.set('travelmode', supportedModes[travelMode]);
  return url.href;
}

export function getOpenStreetMapEmbedUrl(location, markerLocation = location) {
  if (!isValidOfficeCoordinates(location)) return '';

  const latitude = Number(location.latitude);
  const longitude = Number(location.longitude);
  const configuredLatitudeDelta = Number(location.latitudeDelta);
  const latitudeDelta = Number.isFinite(configuredLatitudeDelta) && configuredLatitudeDelta > 0
    ? Math.min(configuredLatitudeDelta, 20)
    : 0.01;
  const longitudeDelta = Math.min(30, latitudeDelta / Math.max(Math.cos(latitude * Math.PI / 180), 0.1));
  const bounds = [
    Math.max(-180, longitude - longitudeDelta),
    Math.max(-90, latitude - latitudeDelta),
    Math.min(180, longitude + longitudeDelta),
    Math.min(90, latitude + latitudeDelta),
  ].map((coordinate) => coordinate.toFixed(6));
  const marker = isValidOfficeCoordinates(markerLocation)
    ? `&marker=${encodeURIComponent(`${Number(markerLocation.latitude)},${Number(markerLocation.longitude)}`)}`
    : '';

  return `https://www.openstreetmap.org/export/embed.html?bbox=${bounds.join('%2C')}&layer=mapnik${marker}`;
}

export async function searchMapLocations(query, signal, language = 'en') {
  const search = String(query || '').trim();
  if (!search) return [];

  const origin = globalThis.location?.origin || 'http://localhost';
  const url = new URL('/api/contact/locations/search', origin);
  url.searchParams.set('q', search);

  const response = await fetch(url.toString(), {
    signal,
    headers: { Accept: 'application/json', 'Accept-Language': language },
  });
  if (!response.ok) throw new Error(`Location search failed (${response.status}).`);

  const payload = await response.json();
  const results = payload?.data?.results;
  if (!Array.isArray(results)) return [];

  return results
    .map((entry) => ({
      name: String(entry.name || entry.display_name || '').trim(),
      address: String(entry.address || entry.display_name || '').trim(),
      latitude: Number(entry.latitude ?? entry.lat),
      longitude: Number(entry.longitude ?? entry.lon),
      zoom: Number(entry.zoom) || 15,
      type: String(entry.type || ''),
    }))
    .filter((entry) => (
      (entry.address || entry.name)
      && Number.isFinite(entry.latitude)
      && entry.latitude >= -90
      && entry.latitude <= 90
      && Number.isFinite(entry.longitude)
      && entry.longitude >= -180
      && entry.longitude <= 180
    ));
}

export async function calculateRoadRoute({ origin, destination, mode = 'driving' }, signal, language = 'en') {
  if (!isValidOfficeCoordinates(origin) || !isValidOfficeCoordinates(destination)
    || !['driving', 'walking', 'cycling'].includes(mode)) {
    throw new Error('Choose a valid starting location, office destination, and travel mode.');
  }

  const requestUrl = new URL('/api/contact/directions/route', globalThis.location?.origin || 'http://localhost');
  const response = await fetch(requestUrl.toString(), {
    method: 'POST',
    signal,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'Accept-Language': language,
    },
    body: JSON.stringify({ origin, mode }),
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload?.error || `Route calculation failed (${response.status}).`);
    error.code = payload?.code;
    throw error;
  }

  const route = payload?.data?.route;
  const distanceMeters = Number(route?.distanceMeters);
  const durationSeconds = Number(route?.durationSeconds);
  const coordinates = route?.coordinates;
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0
    || !Number.isFinite(durationSeconds) || durationSeconds < 0
    || !Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 20_000) {
    throw new Error('The route service returned invalid route details.');
  }

  const normalizedCoordinates = coordinates.map((coordinate) => {
    if (!Array.isArray(coordinate) || coordinate.length < 2) return null;
    const latitude = Number(coordinate[0]);
    const longitude = Number(coordinate[1]);
    return isValidOfficeCoordinates({ latitude, longitude }) ? [latitude, longitude] : null;
  });
  if (normalizedCoordinates.some((coordinate) => !coordinate)) {
    throw new Error('The route service returned invalid route geometry.');
  }

  return { distanceMeters, durationSeconds, coordinates: normalizedCoordinates };
}
