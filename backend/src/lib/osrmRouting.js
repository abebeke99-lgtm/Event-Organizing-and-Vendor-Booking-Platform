const DEFAULT_ROUTING_BASE_URL = 'https://routing.openstreetmap.de';
const USER_AGENT = 'EventHub Contact Page/1.0 (OSRM directions)';
const REQUEST_TIMEOUT_MS = 15_000;

const ROUTING_PROFILES = Object.freeze({
  driving: { service: 'routed-car', profile: 'driving' },
  walking: { service: 'routed-foot', profile: 'foot' },
  cycling: { service: 'routed-bike', profile: 'bike' },
});

function createRoutingError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function isCoordinatePair(value) {
  const latitude = Number(value?.latitude);
  const longitude = Number(value?.longitude);
  return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}

function normalizeCoordinates(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.length > 20_000) {
    throw createRoutingError('INVALID_UPSTREAM_RESPONSE', 'The routing service returned invalid geometry.');
  }

  return coordinates.map((coordinate) => {
    if (!Array.isArray(coordinate) || coordinate.length < 2) {
      throw createRoutingError('INVALID_UPSTREAM_RESPONSE', 'The routing service returned invalid geometry.');
    }
    const longitude = Number(coordinate[0]);
    const latitude = Number(coordinate[1]);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw createRoutingError('INVALID_UPSTREAM_RESPONSE', 'The routing service returned invalid geometry.');
    }
    return [latitude, longitude];
  });
}

export function createOsrmRouting({
  baseUrl = process.env.OSRM_ROUTING_BASE_URL || DEFAULT_ROUTING_BASE_URL,
  fetchImpl = globalThis.fetch,
} = {}) {
  const root = new URL(baseUrl);
  if (root.protocol !== 'https:' || root.username || root.password || root.search || root.hash) {
    throw new TypeError('OSRM_ROUTING_BASE_URL must be an HTTPS origin or path without credentials or query parameters.');
  }
  root.pathname = `${root.pathname.replace(/\/+$/, '')}/`;

  return async function routeWithOsrm({ origin, destination, mode }) {
    const profile = ROUTING_PROFILES[mode];
    if (!profile) throw createRoutingError('INVALID_MODE', 'Choose a supported travel mode.');
    if (!isCoordinatePair(origin) || !isCoordinatePair(destination)) {
      throw createRoutingError('INVALID_COORDINATES', 'Valid origin and destination coordinates are required.');
    }
    if (typeof fetchImpl !== 'function') {
      throw createRoutingError('UPSTREAM_UNAVAILABLE', 'Fetch is unavailable for routing.');
    }

    const coordinatePath = [
      `${Number(origin.longitude)},${Number(origin.latitude)}`,
      `${Number(destination.longitude)},${Number(destination.latitude)}`,
    ].join(';');
    const url = new URL(
      `${profile.service}/route/v1/${profile.profile}/${coordinatePath}`,
      root,
    );
    url.searchParams.set('overview', 'full');
    url.searchParams.set('geometries', 'geojson');
    url.searchParams.set('steps', 'false');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
      });
      if (!response.ok) {
        throw createRoutingError('UPSTREAM_HTTP_ERROR', `The routing service returned ${response.status}.`);
      }

      const payload = await response.json();
      if (payload?.code === 'NoRoute' || payload?.code === 'NoSegment') {
        throw createRoutingError('NO_ROUTE', 'No route was found for these locations.');
      }
      if (payload?.code !== 'Ok') {
        throw createRoutingError('UPSTREAM_ROUTE_ERROR', 'The routing service could not calculate this route.');
      }

      const result = payload.routes?.[0];
      const distanceMeters = Number(result?.distance);
      const durationSeconds = Number(result?.duration);
      if (!Number.isFinite(distanceMeters) || distanceMeters < 0
        || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
        throw createRoutingError('INVALID_UPSTREAM_RESPONSE', 'The routing service returned invalid route details.');
      }

      return {
        distanceMeters,
        durationSeconds,
        coordinates: normalizeCoordinates(result?.geometry?.coordinates),
      };
    } finally {
      clearTimeout(timeout);
    }
  };
}
