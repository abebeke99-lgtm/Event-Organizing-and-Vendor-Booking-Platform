import '../../backend/src/lib/environment.js';
import { inspectExistingEventHubServer } from '../../backend/src/lib/devServerGuard.js';
import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';

const environment = await loadNeonTestEnvironment();
const configuredPort = process.env.PORT?.trim();
const port = configuredPort ? Number(configuredPort) : 4000;
if (Number.isInteger(port) && port > 0 && port <= 65535) {
  const existingServer = await inspectExistingEventHubServer({ port });
  if (existingServer.state === 'running') {
    console.log(`EventHub API is already healthy on port ${port}; reusing the existing instance.`);
    process.exit(0);
  }
  if (existingServer.state === 'unhealthy') {
    console.error(`An EventHub API already owns port ${port}, but its database health check failed. Refusing to start a duplicate.`);
    process.exit(1);
  }
  if (existingServer.state === 'unverified') {
    console.error(`An EventHub API already owns port ${port}, but it is not verified as using the isolated Neon test database. Refusing to reuse it.`);
    process.exit(1);
  }
  if (existingServer.state === 'occupied') {
    console.error(`Port ${port} is occupied by a service that is not EventHub. No process was stopped.`);
    console.error('Inspect the owning PID before choosing another port or stopping that service.');
    process.exit(1);
  }
  if (existingServer.state === 'unknown') {
    console.error(`Could not safely verify whether port ${port} is available. Refusing to start another backend.`);
    process.exit(1);
  }
}

Object.assign(process.env, environment, {
  DB_DIALECT: 'postgres',
  EVENTHUB_DEV_DATABASE_MODE: 'neon-test',
});

await import('../../backend/src/server.js');