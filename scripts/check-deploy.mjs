#!/usr/bin/env node
const rawApiUrl = (process.argv[2] || process.env.API_URL || process.env.VITE_API_URL || '').trim();

if (!rawApiUrl) {
  console.error('Usage: node scripts/check-deploy.mjs <API_URL>');
  process.exit(2);
}

function buildHealthUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    console.error('API_URL must be a valid absolute URL.');
    process.exit(2);
  }
  const basePath = url.pathname.replace(/\/+$/, '');
  url.pathname = basePath.endsWith('/api') ? `${basePath}/health` : `${basePath}/api/health`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

const healthUrl = buildHealthUrl(rawApiUrl);
const deadline = Date.now() + 90_000;
const retryIntervalMs = 5_000;
let attempts = 0;

async function probe() {
  attempts += 1;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(healthUrl, {
      signal: controller.signal,
      headers: { accept: 'application/json' },
    });
    const responseTimeMs = Date.now() - startedAt;
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const databaseConnected = body?.database === true
      || body?.database === 'connected'
      || body?.databaseConnection?.connected === true;
    const healthy = response.ok && databaseConnected;
    console.log(
      `[attempt ${attempts}] HTTP ${response.status} in ${responseTimeMs} ms - `
        + `database ${databaseConnected ? 'connected' : 'not connected'}`,
    );
    return { healthy, responseTimeMs, databaseConnected };
  } catch (error) {
    const responseTimeMs = Date.now() - startedAt;
    const reason = error?.name === 'AbortError'
      ? 'request timed out'
      : (error?.code || error?.message || 'request failed');
    console.log(`[attempt ${attempts}] no response after ${responseTimeMs} ms - ${reason}`);
    return { healthy: false, responseTimeMs, databaseConnected: false };
  } finally {
    clearTimeout(timeout);
  }
}

let lastResult = null;
while (Date.now() < deadline) {
  lastResult = await probe();
  if (lastResult.healthy) {
    console.log(`Deployment healthy: ${healthUrl}`);
    process.exit(0);
  }
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) break;
  await new Promise((resolve) => setTimeout(resolve, Math.min(retryIntervalMs, remainingMs)));
}

console.error(
  `Deployment check failed after ${attempts} attempt(s): ${healthUrl} did not report a connected database within 90 seconds.`,
);
process.exit(1);
