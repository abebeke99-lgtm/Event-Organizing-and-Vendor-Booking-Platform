const fs = require('node:fs');
const path = require('node:path');
const dotenv = require('dotenv');

const backendDirectory = path.resolve(__dirname, '../../backend');
const defaultTestEnvironmentPath = path.join(backendDirectory, '.env.neon-test');
const defaultProductionEnvironmentPath = path.join(backendDirectory, '.env');

function readEnvironment(filePath, label) {
  try {
    return dotenv.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    throw new Error(`${label} PostgreSQL configuration could not be read.`);
  }
}

function parseNeonIdentity(value, label) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${label} PostgreSQL configuration cannot be verified for Neon isolation.`);
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !url.hostname.endsWith('.neon.tech')
    || !url.username
    || !url.password
    || url.pathname.length < 2
    || !['require', 'verify-full'].includes(url.searchParams.get('sslmode'))) {
    throw new Error(`${label} PostgreSQL configuration cannot be verified for Neon isolation.`);
  }

  let database;
  try {
    database = decodeURIComponent(url.pathname.slice(1));
  } catch {
    throw new Error(`${label} PostgreSQL configuration cannot be verified for Neon isolation.`);
  }

  return {
    host: url.hostname.toLowerCase().replace(/-pooler(?=\.|$)/, ''),
    database,
    pooled: url.hostname.split('.')[0].endsWith('-pooler'),
  };
}

function getDatabaseConnectionString({
  testEnvironmentPath = defaultTestEnvironmentPath,
  productionEnvironmentPath = defaultProductionEnvironmentPath,
  environment = process.env,
} = {}) {
  if (environment.NODE_ENV === 'production') {
    throw new Error('Diagnostic PostgreSQL access is unavailable in production.');
  }

  const testEnvironment = readEnvironment(testEnvironmentPath, 'Neon test');
  const productionFileEnvironment = readEnvironment(productionEnvironmentPath, 'Production');
  const testConnectionString = testEnvironment.DATABASE_URL?.trim();
  const directConnectionString = testEnvironment.DIRECT_URL?.trim();
  if (!testConnectionString || !directConnectionString) {
    throw new Error('Neon test DATABASE_URL and DIRECT_URL are required for diagnostic access.');
  }

  const testIdentity = parseNeonIdentity(testConnectionString, 'Neon test');
  const directIdentity = parseNeonIdentity(directConnectionString, 'Neon test direct');
  if (testIdentity.database !== 'eventhub'
    || directIdentity.database !== 'eventhub'
    || !testIdentity.pooled
    || directIdentity.pooled
    || testIdentity.host !== directIdentity.host) {
    throw new Error('Neon test PostgreSQL configuration does not target the isolated eventhub branch.');
  }

  const productionEnvironment = { ...productionFileEnvironment, ...environment };
  const productionUrls = ['DATABASE_URL', 'DIRECT_URL']
    .map((name) => productionEnvironment[name]?.trim())
    .filter(Boolean);
  if (!productionUrls.length) {
    throw new Error('Production PostgreSQL configuration is required to verify Neon test isolation.');
  }

  const productionIdentities = productionUrls.map((url) => parseNeonIdentity(url, 'Production'));
  if (productionIdentities.some(({ host }) => host === testIdentity.host)) {
    throw new Error('Neon test database uses the production branch; refusing diagnostic access.');
  }

  return testConnectionString;
}

module.exports = { getDatabaseConnectionString };
