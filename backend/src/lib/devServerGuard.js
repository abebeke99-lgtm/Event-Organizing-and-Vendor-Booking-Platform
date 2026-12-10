const EVENTHUB_SERVICE = 'event-organizing-and-vendor-booking-api';

async function request(fetchImpl, url, timeoutMs) {
  return fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
}

export async function inspectExistingEventHubServer({
  port,
  fetchImpl = globalThis.fetch,
  timeoutMs = 10_000,
  expectedDatabaseMode = 'neon-test',
} = {}) {
  try {
    const rootResponse = await request(fetchImpl, `http://127.0.0.1:${port}/`, timeoutMs);
    if (!rootResponse.ok) return { state: 'occupied' };

    let root;
    try {
      root = await rootResponse.json();
    } catch {
      return { state: 'occupied' };
    }
    if (root?.service !== EVENTHUB_SERVICE) return { state: 'occupied' };

    const healthResponse = await request(fetchImpl, `http://127.0.0.1:${port}/api/health`, timeoutMs);
    if (!healthResponse.ok) return { state: 'unhealthy' };

    let health;
    try {
      health = await healthResponse.json();
    } catch {
      return { state: 'unhealthy' };
    }
    if (health?.status !== 'ok'
      || (health?.database !== true && health?.database !== 'connected')) {
      return { state: 'unhealthy' };
    }
    return health.databaseMode === expectedDatabaseMode
      ? { state: 'running' }
      : { state: 'unverified' };
  } catch (error) {
    if (error?.cause?.code === 'ECONNREFUSED' || error?.code === 'ECONNREFUSED') {
      return { state: 'available' };
    }
    return { state: 'unknown' };
  }
}
