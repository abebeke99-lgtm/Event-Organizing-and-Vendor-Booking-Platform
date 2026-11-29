const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'EventHub Contact Page/1.0 (OpenStreetMap location search)';
const CACHE_DURATION_MS = 24 * 60 * 60 * 1000;
const CACHE_LIMIT = 256;
const REQUEST_INTERVAL_MS = 1000;

function getZoom(boundingbox) {
  if (!Array.isArray(boundingbox) || boundingbox.length < 4) return 15;
  const [south, north, west, east] = boundingbox.map(Number);
  if (![south, north, west, east].every(Number.isFinite)) return 15;
  const latitudeDelta = Math.abs(north - south);
  const longitudeDelta = Math.abs(east - west);
  const delta = Math.max(latitudeDelta, longitudeDelta);
  return Math.min(17, Math.max(4, Math.round(Math.log2(360 / Math.max(delta, 0.005)))));
}

function normalizeResults(entries) {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => ({
      name: String(entry.name || entry.display_name || '').trim(),
      address: String(entry.display_name || '').trim(),
      latitude: Number(entry.lat),
      longitude: Number(entry.lon),
      zoom: getZoom(entry.boundingbox),
      type: String(entry.type || ''),
    }))
    .filter((entry) => (
      (entry.name || entry.address)
      && Number.isFinite(entry.latitude)
      && entry.latitude >= -90
      && entry.latitude <= 90
      && Number.isFinite(entry.longitude)
      && entry.longitude >= -180
      && entry.longitude <= 180
    ))
    .slice(0, 6);
}

export function createNominatimSearch({
  endpoint = NOMINATIM_ENDPOINT,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
} = {}) {
  const cache = new Map();
  let upstreamQueue = Promise.resolve();
  let lastRequestAt = 0;

  return async function searchNominatim(query, language = 'en') {
    const normalizedQuery = String(query || '').trim().replace(/\s+/g, ' ');
    const normalizedLanguage = language === 'am' ? 'am' : 'en';
    const cacheKey = `${normalizedLanguage}:${normalizedQuery.toLocaleLowerCase()}`;
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now()) return cached.results;
    if (typeof fetchImpl !== 'function') throw new TypeError('Fetch is unavailable for location search.');

    const request = upstreamQueue.then(async () => {
      const delay = Math.max(0, REQUEST_INTERVAL_MS - (now() - lastRequestAt));
      if (delay) await wait(delay);
      lastRequestAt = now();

      const url = new URL(endpoint);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('addressdetails', '1');
      url.searchParams.set('limit', '6');
      url.searchParams.set('q', normalizedQuery);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetchImpl(url, {
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'Accept-Language': normalizedLanguage,
            'User-Agent': USER_AGENT,
          },
        });
        if (!response.ok) throw new Error(`Nominatim location search failed (${response.status}).`);
        const results = normalizeResults(await response.json());
        cache.set(cacheKey, { results, expiresAt: now() + CACHE_DURATION_MS });
        if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
        return results;
      } finally {
        clearTimeout(timeout);
      }
    });
    upstreamQueue = request.catch(() => {});
    return request;
  };
}
