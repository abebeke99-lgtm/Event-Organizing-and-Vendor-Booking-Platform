import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { getDatabaseConnectionString } = require('../../scripts/database/localPostgresConnection.cjs');

async function createEnvironmentFiles(testDatabaseUrl, testDirectUrl, productionDatabaseUrl) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'eventhub-db-config-'));
  const backendDirectory = path.join(directory, 'backend');
  await mkdir(backendDirectory);
  const testEnvironmentPath = path.join(backendDirectory, '.env.neon-test');
  const productionEnvironmentPath = path.join(backendDirectory, '.env');
  await writeFile(
    testEnvironmentPath,
    `DATABASE_URL=${testDatabaseUrl}\nDIRECT_URL=${testDirectUrl}\n`,
  );
  await writeFile(productionEnvironmentPath, `DATABASE_URL=${productionDatabaseUrl}\n`);
  return { directory, testEnvironmentPath, productionEnvironmentPath };
}

test('diagnostic database config returns only the isolated Neon test pool URL', async (t) => {
  const configuration = await createEnvironmentFiles(
    'postgresql://test:test@ep-test-pooler.region.neon.tech/eventhub?sslmode=require',
    'postgresql://test:test@ep-test.region.neon.tech/eventhub?sslmode=require',
    'postgresql://prod:prod@ep-production.region.neon.tech/eventhub?sslmode=require',
  );
  t.after(() => rm(configuration.directory, { recursive: true, force: true }));

  assert.equal(
    getDatabaseConnectionString({ ...configuration, environment: {} }),
    'postgresql://test:test@ep-test-pooler.region.neon.tech/eventhub?sslmode=require',
  );
});

test('diagnostic database config refuses the production Neon branch', async (t) => {
  const configuration = await createEnvironmentFiles(
    'postgresql://test:test@ep-same-pooler.region.neon.tech/eventhub?sslmode=require',
    'postgresql://test:test@ep-same.region.neon.tech/eventhub?sslmode=require',
    'postgresql://prod:prod@ep-same.region.neon.tech/eventhub?sslmode=require',
  );
  t.after(() => rm(configuration.directory, { recursive: true, force: true }));

  assert.throws(
    () => getDatabaseConnectionString({ ...configuration, environment: {} }),
    /uses the production branch; refusing diagnostic access/,
  );
});
