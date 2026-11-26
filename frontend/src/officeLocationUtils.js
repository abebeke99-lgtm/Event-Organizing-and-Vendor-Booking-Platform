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

  return {
    view: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
    directions: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}`,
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

export async function searchMapLocations(query, signal) {
  const search = String(query || '').trim();
  if (!search) return [];

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '6');
  url.searchParams.set('q', search);

  const response = await fetch(url.toString(), {
    signal,
    headers: { Accept: 'application/json', 'Accept-Language': 'en' },
  });
  if (!response.ok) throw new Error(`Location search failed (${response.status}).`);

  const results = await response.json();
  if (!Array.isArray(results)) return [];

  return results
    .map((entry) => ({
      name: String(entry.name || entry.display_name || '').trim(),
      address: String(entry.display_name || '').trim(),
      latitude: Number(entry.lat),
      longitude: Number(entry.lon),
      type: String(entry.type || ''),
    }))
    .filter((entry) => (
      entry.address
      && Number.isFinite(entry.latitude)
      && entry.latitude >= -90
      && entry.latitude <= 90
      && Number.isFinite(entry.longitude)
      && entry.longitude >= -180
      && entry.longitude <= 180
    ));
}
