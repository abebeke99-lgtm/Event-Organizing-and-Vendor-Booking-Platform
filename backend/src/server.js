import { createServer } from 'node:http';
import { getAiProviderConfiguration } from './services/aiProvider.js';
import { getDatabaseDialect, getStartupConfigurationErrors } from './lib/startupConfig.js';
import { closeSmtpTransports, validateEmailVerificationConfiguration } from './lib/passwordResetEmail.js';
import { inspectExistingEventHubServer } from './lib/devServerGuard.js';
import { createSocketServer, listenForPostgresNotifications } from './lib/socketServer.js';
import { startNotificationCampaignScheduler } from './lib/notificationCampaignScheduler.js';
import { startAdminNotificationEmailScheduler } from './lib/adminNotificationService.js';
import { createR2Storage } from './lib/r2Storage.js';

const configuredDialect = process.env.DB_DIALECT?.trim();
if (process.env.NODE_ENV !== 'production' && !configuredDialect) {
  const { loadNeonTestEnvironment } = await import('./lib/neonTestEnvironment.js');
  Object.assign(process.env, await loadNeonTestEnvironment(), {
    DB_DIALECT: 'postgres',
    EVENTHUB_DEV_DATABASE_MODE: 'neon-test',
  });
}

if (configuredDialect === 'mysql') {
  throw new Error('DB_DIALECT must be postgres. MySQL runtime support has been removed.');
}

const configuredPort = process.env.PORT?.trim();
const PORT = configuredPort ? Number(configuredPort) : 4000;
const HOST = '0.0.0.0';
const configurationErrors = getStartupConfigurationErrors();
const emailVerificationConfiguration = validateEmailVerificationConfiguration();
if (!emailVerificationConfiguration.configured) {
  console.warn(
    `Email verification is unavailable; missing or invalid variables: ${emailVerificationConfiguration.missingOrInvalidVariables.join(', ')}.`,
  );
}

const aiProviderConfiguration = getAiProviderConfiguration();
if (!aiProviderConfiguration.configured) {
  const reason = aiProviderConfiguration.placeholderKeyDetected
    ? 'contains a placeholder instead of a real key'
    : 'is not configured';
  console.warn(
    `AI chat is unavailable because ${aiProviderConfiguration.keyName} ${reason}. `
      + 'Set the selected provider key in backend/.env or the backend hosting provider secret settings. '
      + 'The key is never logged or returned by the API.',
  );
}

const errors = [...configurationErrors];

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  errors.push('PORT must be an integer between 1 and 65535.');
}

if (errors.length) {
  console.error('Required configuration is incomplete or invalid:', errors.join(', '));
  process.exitCode = 1;
} else {
  const databaseDialect = getDatabaseDialect();
  const [{ formatDatabaseError, getDatabaseFailureCode, pool, verifyDatabaseConnection }, { createApp }, { loadPaymentProviders }] = await Promise.all([
    import('./db.js'),
    import('./app.js'),
    import('./lib/paymentProvider.js'),
  ]);
  let databaseConnected = false;
  try {
    await verifyDatabaseConnection();
    databaseConnected = true;
  } catch (error) {
    console.error(`PostgreSQL connection failed [${getDatabaseFailureCode(error)}]:`, formatDatabaseError(error));
    process.exitCode = 1;
  }

  if (!process.exitCode) {
    if (databaseConnected) console.log('Database connected.');
    const paymentProviders = await loadPaymentProviders();
    let storage = null;
    try {
      storage = createR2Storage();
      if (!storage) {
        console.warn('Cloudflare R2 storage is not configured; private file uploads will be unavailable.');
      }
    } catch (error) {
      console.warn(`Cloudflare R2 storage is unavailable: ${error.message}`);
    }
    const app = createApp({ paymentProviders, databaseDialect, storage });
    const server = createServer(app);
    const io = createSocketServer(server, { database: pool });
    const stopNotificationListener = await listenForPostgresNotifications(io);
    const stopNotificationCampaignScheduler = startNotificationCampaignScheduler({ database: pool });
    const stopAdminNotificationEmailScheduler = startAdminNotificationEmailScheduler({
      database: pool,
      emailSender: app.locals.notificationServices?.emailSender,
    });
    server.listen(PORT, HOST, () => {
      console.log(`Admin API listening on ${HOST}:${PORT}`);
    });

    let resourceClosePromise;
    function closeResources() {
      if (!resourceClosePromise) {
        resourceClosePromise = (async () => {
          try {
            stopNotificationCampaignScheduler();
            stopAdminNotificationEmailScheduler();
            await new Promise((resolve, reject) => {
              io.close((error) => error ? reject(error) : resolve());
            });
            await stopNotificationListener();
          } finally {
            closeSmtpTransports();
            storage?.close();
            await pool.end();
          }
        })();
      }
      return resourceClosePromise;
    }

    server.on('error', async (error) => {
      if (error.code === 'EADDRINUSE') {
        const expectedDatabaseMode = process.env.NODE_ENV === 'production' ? 'production' : 'neon-test';
        const existingServer = await inspectExistingEventHubServer({
          port: PORT,
          expectedDatabaseMode,
        });
        if (existingServer.state === 'running') {
          console.log(`EventHub API is already healthy on port ${PORT}; duplicate startup is exiting.`);
          process.exitCode = 0;
        } else {
          const message = existingServer.state === 'unhealthy'
            ? `An EventHub API already owns port ${PORT}, but its database health check failed.`
            : existingServer.state === 'unverified'
              ? `An EventHub API already owns port ${PORT}, but its database mode could not be verified.`
              : existingServer.state === 'occupied'
                ? `Port ${PORT} is occupied by a service that is not EventHub.`
                : `Port ${PORT} is already in use, but its service could not be verified.`;
          console.error(`${message} No process was stopped.`);
          console.error(`Inspect its owner with: netstat -ano | findstr :${PORT}`);
          process.exitCode = 1;
        }
      } else {
        console.error('Backend server error:', error.message || error.code || error.name || 'Unknown server error');
        process.exitCode = 1;
      }
      void closeResources().catch((closeError) => {
        console.error('Failed to release backend resources:', formatDatabaseError(closeError));
      });
    });

    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => {
        console.log(`Received ${signal}; shutting down the backend server.`);
        void closeResources().catch((error) => {
          console.error('Failed to shut down cleanly:', formatDatabaseError(error));
          process.exitCode = 1;
        });
      });
    }
  }
}
