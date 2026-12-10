import { loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';
import { resolveApiBaseUrl } from './src/api/apiUrl.js';

const frontendDirectory = fileURLToPath(new URL('.', import.meta.url));

function loadEnvironmentWithoutApiUrlOverride() {
  const inheritedApiUrl = process.env.VITE_API_URL;
  delete process.env.VITE_API_URL;

  try {
    return loadEnv('development', frontendDirectory, '');
  } finally {
    if (inheritedApiUrl !== undefined) process.env.VITE_API_URL = inheritedApiUrl;
  }
}

export function getApiHealthUrl(configuredApiUrl) {
  const apiBaseUrl = resolveApiBaseUrl(configuredApiUrl, false);
  return new URL(`${apiBaseUrl}/health`).toString();
}

export async function waitForApi(
  healthUrl,
  { timeoutMs = 60_000, pollIntervalMs = 500, fetchImpl = fetch } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let lastResult = 'unreachable';

  while (Date.now() < deadline) {
    try {
      const requestTimeout = Math.max(1, Math.min(2_000, deadline - Date.now()));
      const response = await fetchImpl(healthUrl, { signal: AbortSignal.timeout(requestTimeout) });
      if (!response.ok) {
        lastResult = `HTTP ${response.status}`;
      } else {
        let health;
        try {
          health = await response.json();
        } catch {
          health = null;
        }
        if (!health) {
          lastResult = 'invalid health response';
        } else if (health.status === 'ok'
          && (health?.database === true || health?.database === 'connected')
          && health?.databaseMode === 'neon-test') {
          return;
        } else {
          lastResult = 'isolated Neon test database not verified';
        }
      }
    } catch {
      lastResult = 'unreachable';
    }

    const remaining = deadline - Date.now();
    if (remaining > 0) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)));
    }
  }

  throw new Error(`Backend health check failed (${lastResult}) within ${timeoutMs} ms.`);
}

async function main() {
  const environment = loadEnvironmentWithoutApiUrlOverride();
  const healthUrl = getApiHealthUrl(environment.VITE_API_URL);

  try {
    await waitForApi(healthUrl);
    try {
      const existingResponse = await fetch('http://127.0.0.1:5173/', {
        signal: AbortSignal.timeout(2_000),
      });
      const existingHtml = existingResponse.ok ? await existingResponse.text() : '';
      if (existingHtml.includes('<title>EventHub')) {
        console.log('EventHub frontend is already healthy on port 5173; reusing the existing instance.');
        const keepAlive = setInterval(() => {}, 60_000);
        for (const signal of ['SIGINT', 'SIGTERM']) {
          process.once(signal, () => {
            clearInterval(keepAlive);
            process.exit(0);
          });
        }
        return;
      }
    } catch {
      // Port 5173 is available; continue to Vite startup.
    }
    console.log('Backend API is ready; starting Vite.');
  } catch (error) {
    console.error(`Frontend startup stopped: ${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
