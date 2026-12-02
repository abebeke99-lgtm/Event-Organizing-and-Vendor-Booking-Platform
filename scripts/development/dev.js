import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import '../../backend/src/lib/environment.js';
import { inspectExistingEventHubServer } from '../../backend/src/lib/devServerGuard.js';
import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';

await loadNeonTestEnvironment();
const configuredPort = process.env.PORT?.trim();
const port = configuredPort ? Number(configuredPort) : 4000;
const validPort = Number.isInteger(port) && port > 0 && port <= 65535;
const existingServer = validPort
  ? await inspectExistingEventHubServer({ port })
  : { state: 'available' };

if (existingServer.state === 'running') {
  console.log(`EventHub API is already healthy on port ${port}; reusing the existing instance.`);
  const keepAlive = setInterval(() => {}, 60_000);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      clearInterval(keepAlive);
      process.exit(0);
    });
  }
} else if (existingServer.state === 'unhealthy') {
  console.error(`An EventHub API already owns port ${port}, but its database health check failed. Refusing to start a duplicate.`);
  process.exitCode = 1;
} else if (existingServer.state === 'unverified') {
  console.error(`An EventHub API already owns port ${port}, but it is not verified as using the isolated Neon test database. Refusing to reuse it.`);
  process.exitCode = 1;
} else if (existingServer.state === 'occupied') {
  console.error(`Port ${port} is occupied by a service that is not EventHub. No process was stopped.`);
  console.error('Inspect the owning PID before choosing another port or stopping that service.');
  process.exitCode = 1;
} else if (existingServer.state === 'unknown') {
  console.error(`Could not safely verify whether port ${port} is available. Refusing to start another backend.`);
  process.exitCode = 1;
} else {
  const watcher = spawn(process.execPath, ['--watch', fileURLToPath(new URL('./dev-neon.js', import.meta.url))], {
    stdio: 'inherit',
  });

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => watcher.kill(signal));
  }

  watcher.once('error', (error) => {
    console.error('Failed to start the backend development watcher:', error.message);
    process.exitCode = 1;
  });
  watcher.once('exit', (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}
