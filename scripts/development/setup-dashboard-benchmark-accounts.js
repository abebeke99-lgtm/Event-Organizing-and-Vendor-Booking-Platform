import { once } from 'node:events';
import { createApp } from '../../backend/src/app.js';
import { getDashboardBenchmarkAccounts } from '../../backend/src/lib/dashboardBenchmarkAccounts.js';
import { provisionAdministrator } from '../../backend/src/lib/adminProvisioning.js';
import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../../backend/src/postgresDb.js';

const accounts = getDashboardBenchmarkAccounts(process.env);
const accountByRole = new Map(accounts.map((account) => [account.role, account]));
const emailAddresses = accounts.map(({ email }) => email);

let database;
let server;
let adminCookie;

async function postJson(baseUrl, path, body, cookie) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Account setup request ${path} failed with HTTP ${response.status}.`);
  }
  return response;
}

try {
  const environment = await loadNeonTestEnvironment();
  database = createPostgresDatabase(environment);

  const existingAccounts = await database.runtimeAdapter.query(
    'SELECT email FROM users WHERE LOWER(email) = ANY($1::varchar[])',
    [emailAddresses],
  );
  if (existingAccounts.rowCount) {
    throw new Error('One or more benchmark emails already exist; refusing to modify existing accounts.');
  }

  const roleResult = await database.runtimeAdapter.query(
    `SELECT id, LOWER(name) AS name FROM roles
     WHERE is_active = TRUE AND is_admin = FALSE
       AND LOWER(name) = ANY($1::varchar[])`,
    [['provider', 'customer']],
  );
  const roleIds = new Map(roleResult.rows.map(({ id, name }) => [name, id]));
  if (!roleIds.has('provider') || !roleIds.has('customer')) {
    throw new Error('Active Provider and Customer roles are required before account setup.');
  }
  const serviceCategoryResult = await database.runtimeAdapter.query(
    'SELECT id FROM service_categories WHERE is_active = TRUE ORDER BY id LIMIT 1',
  );
  const providerCategoryId = serviceCategoryResult.rows[0]?.id;
  if (!providerCategoryId) {
    throw new Error('An active service category is required to provision the Provider benchmark account.');
  }

  const admin = accountByRole.get('admin');
  await provisionAdministrator(database.runtimeAdapter, {
    email: admin.email,
    name: admin.name,
    password: admin.password,
  });

  const app = createApp({ database: database.runtimeAdapter, databaseDialect: 'postgres' });
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const login = await postJson(baseUrl, '/api/auth/login', {
    email: admin.email,
    password: admin.password,
  });
  const setCookie = login.headers.get('set-cookie');
  const adminSession = setCookie?.match(/(?:^|,\s*)admin_session=([^;]+)/)?.[1];
  if (!adminSession) {
    throw new Error('Admin login succeeded but did not issue the expected administrator session cookie.');
  }
  adminCookie = `admin_session=${adminSession}`;

  for (const role of ['provider', 'customer']) {
    const account = accountByRole.get(role);
    const user = {
      full_name: account.name,
      email: account.email,
      password: account.password,
      role_id: roleIds.get(role),
    };
    if (role === 'provider') {
      user.business_name = `${account.name} Test Services`.slice(0, 160);
      user.category_id = providerCategoryId;
    }
    await postJson(baseUrl, '/api/admin/users', user, adminCookie);
  }

  for (const account of accounts) {
    const isAdmin = account.role === 'admin';
    const loginPath = isAdmin ? '/api/auth/login' : '/api/platform/login';
    const sessionPath = isAdmin ? '/api/auth/me' : '/api/platform/me';
    const logoutPath = isAdmin ? '/api/auth/logout' : '/api/platform/logout';
    const cookieName = isAdmin ? 'admin_session' : 'platform_session';
    const accountLogin = await postJson(baseUrl, loginPath, {
      email: account.email,
      password: account.password,
    });
    const cookie = accountLogin.headers.get('set-cookie')
      ?.match(new RegExp(`(?:^|,\\s*)${cookieName}=([^;]+)`))?.[1];
    if (!cookie) throw new Error(`Login verification failed for the ${account.role} benchmark account.`);

    const sessionResponse = await fetch(`${baseUrl}${sessionPath}`, {
      headers: { Cookie: `${cookieName}=${cookie}` },
    });
    const sessionBody = await sessionResponse.json();
    const verifiedRole = isAdmin ? sessionBody.user?.role : sessionBody.data?.user?.role;
    if (!sessionResponse.ok || verifiedRole !== account.role) {
      throw new Error(`Session verification failed for the ${account.role} benchmark account.`);
    }

    await postJson(baseUrl, logoutPath, {}, `${cookieName}=${cookie}`);
  }

  adminCookie = null;
  console.log('Created isolated Neon test accounts for Admin, Provider, and Customer.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Dashboard benchmark account setup failed.');
  process.exitCode = 1;
} finally {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }
  if (database) await database.close();
}
