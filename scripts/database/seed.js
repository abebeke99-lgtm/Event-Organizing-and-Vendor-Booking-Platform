import '../../backend/src/lib/environment.js';
import bcrypt from 'bcryptjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isStrongPassword, normalizeEmail } from '../../backend/src/lib/authFlow.js';
import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';
import {
  createPostgresDatabase,
  formatPostgresError,
  getPostgresFailureCode,
} from '../../backend/src/postgresDb.js';

const REQUIRED_VARIABLES = [
  'ADMIN_EMAIL',
  'SEED_ADMIN_PASSWORD',
  'SEED_CUSTOMER_PASSWORD',
  'SEED_VENDOR_PASSWORD',
];

const SAMPLE_CATEGORIES = [
  { name: 'Catering', description: 'Food and beverage services for events.' },
  { name: 'Photography', description: 'Event photography and media coverage.' },
  { name: 'Event Rentals', description: 'Furniture and equipment for events.' },
];

const SAMPLE_EVENTS = [
  {
    title: 'EventHub Sample - Addis Wedding Celebration',
    eventType: 'Wedding',
    city: 'Addis Ababa',
    venue: 'Unity Hall',
    daysFromNow: 45,
    budget: 180000,
  },
  {
    title: 'EventHub Sample - Innovation Conference',
    eventType: 'Conference',
    city: 'Addis Ababa',
    venue: 'Technology Center',
    daysFromNow: 75,
    budget: 95000,
  },
  {
    title: 'EventHub Sample - Community Arts Festival',
    eventType: 'Festival',
    city: 'Bahir Dar',
    venue: 'Lakeside Pavilion',
    daysFromNow: 105,
    budget: 65000,
  },
];

export class SeedConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SeedConfigurationError';
  }
}

export class SeedDataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SeedDataError';
  }
}

export function readSeedConfiguration(environment = process.env) {
  const missing = REQUIRED_VARIABLES.filter((name) => (
    typeof environment[name] !== 'string' || !environment[name].trim()
  ));
  if (missing.length) {
    throw new SeedConfigurationError(
      `Set the required seed environment variables: ${missing.join(', ')}.`,
    );
  }

  const email = normalizeEmail(environment.ADMIN_EMAIL);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new SeedConfigurationError('ADMIN_EMAIL must be a valid email address.');
  }

  const accounts = [
    { email, password: environment.SEED_ADMIN_PASSWORD, name: 'EventHub Administrator', role: 'admin' },
    {
      email: 'customer@example.com',
      password: environment.SEED_CUSTOMER_PASSWORD,
      name: 'Sample Event Customer',
      role: 'customer',
    },
    {
      email: 'provider@example.com',
      password: environment.SEED_VENDOR_PASSWORD,
      name: 'Sample Event Provider',
      role: 'provider',
    },
  ];

  if (new Set(accounts.map((account) => account.email)).size !== accounts.length) {
    throw new SeedConfigurationError(
      'ADMIN_EMAIL must be different from the sample customer and provider addresses.',
    );
  }

  for (const account of accounts) {
    const passwordLength = Array.from(account.password).length;
    const passwordBytes = Buffer.byteLength(account.password, 'utf8');
    const validPassword = account.role === 'admin'
      ? isStrongPassword(account.password) && passwordBytes <= 72
      : passwordLength >= 24
        && passwordBytes <= 72
        && /[A-Z]/.test(account.password)
        && /[a-z]/.test(account.password)
        && /\d/.test(account.password);
    if (!validPassword) {
      const variable = account.role === 'provider'
        ? 'SEED_VENDOR_PASSWORD'
        : `SEED_${account.role.toUpperCase()}_PASSWORD`;
      const requirements = account.role === 'admin'
        ? '12-16 characters, uppercase and lowercase letters, a digit, and at most 72 UTF-8 bytes'
        : 'at least 24 characters, uppercase and lowercase letters, a digit, and at most 72 UTF-8 bytes';
      throw new SeedConfigurationError(`${variable} must contain ${requirements}.`);
    }
  }

  return accounts;
}

export async function hashSeedPasswords(accounts) {
  return Promise.all(accounts.map((account) => bcrypt.hash(account.password, 12)));
}

export async function ensureSeedUser(client, account, passwordHash, roleId) {
  const result = await client.query(
    `INSERT INTO users (full_name, email, password_hash, status)
     VALUES ($1, $2, $3, 'active')
     ON CONFLICT (LOWER(email)) DO NOTHING
     RETURNING id`,
    [account.name, account.email, passwordHash],
  );
  let userId = result.rows[0]?.id;
  const isNewUser = Boolean(userId);
  if (!userId) {
    const existing = await client.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) FOR UPDATE',
      [account.email],
    );
    userId = existing.rows[0]?.id;
  }
  if (!userId) throw new SeedDataError('The database did not return an account identifier.');

  if (!isNewUser) {
    const existingRole = await client.query(
      'SELECT 1 FROM user_roles WHERE user_id = $1 AND role_id = $2',
      [userId, roleId],
    );
    if (!existingRole.rows[0]) {
      throw new SeedDataError(
        'A seed email is already used by an account without its expected role; refusing to change that account.',
      );
    }
    return userId;
  }

  await client.query(
    `INSERT INTO user_roles (user_id, role_id)
     VALUES ($1, $2)
     ON CONFLICT (user_id, role_id) DO NOTHING`,
    [userId, roleId],
  );
  return userId;
}

async function ensureServiceCategory(client, category) {
  await client.query(
    `INSERT INTO service_categories (name, description)
     VALUES ($1, $2)
     ON CONFLICT (name) DO NOTHING`,
    [category.name, category.description],
  );
  const result = await client.query(
    'SELECT id FROM service_categories WHERE name = $1 AND is_active = TRUE',
    [category.name],
  );
  if (!result.rows[0]) {
    throw new SeedDataError('A required service category is unavailable or inactive.');
  }
  return result.rows[0].id;
}

async function ensureVendorProfile(client, userId, categoryId) {
  await client.query(
    `INSERT INTO vendor_profiles
       (user_id, business_name, category_id, city, description, verification_status)
     VALUES ($1, 'Sample Event Services', $2, 'Addis Ababa',
       'Catering, photography, and event rental services.', 'verified')
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, categoryId],
  );
  const result = await client.query(
    'SELECT id, category_id FROM vendor_profiles WHERE user_id = $1',
    [userId],
  );
  if (!result.rows[0]) throw new SeedDataError('The sample vendor profile could not be loaded.');
  return result.rows[0];
}

async function ensureService(client, vendorId, categoryId, service) {
  const existing = await client.query(
    `SELECT id, status FROM services
     WHERE vendor_id = $1 AND LOWER(title) = LOWER($2)
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [vendorId, service.title],
  );
  if (existing.rows[0]) {
    if (existing.rows[0].status !== 'active') {
      throw new SeedDataError('A sample service already exists but is not active.');
    }
    return existing.rows[0].id;
  }

  const inserted = await client.query(
    `INSERT INTO services (vendor_id, category_id, title, description, price, currency, status)
     VALUES ($1, $2, $3, $4, $5, 'ETB', 'active')
     RETURNING id`,
    [vendorId, categoryId, service.title, service.description, service.price],
  );
  return inserted.rows[0].id;
}

async function ensureEvent(client, eventOwnerId, event) {
  const existing = await client.query(
    `SELECT id FROM events
     WHERE organizer_id = $1 AND title = $2
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [eventOwnerId, event.title],
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const startDate = new Date(Date.now() + event.daysFromNow * 24 * 60 * 60 * 1000);
  const endDate = new Date(startDate.getTime() + 5 * 60 * 60 * 1000);
  const inserted = await client.query(
    `INSERT INTO events
       (organizer_id, title, event_type, city, venue, start_date, end_date, budget,
        status, is_featured, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'published', FALSE, NOW())
     RETURNING id`,
    [
      eventOwnerId,
      event.title,
      event.eventType,
      event.city,
      event.venue,
      startDate,
      endDate,
      event.budget,
    ],
  );
  return inserted.rows[0].id;
}

async function ensureBooking(client, {
  eventId,
  vendorId,
  serviceId,
  serviceDescription,
  amount,
  scheduledDate,
}) {
  const existing = await client.query(
    `SELECT id FROM bookings
     WHERE event_id = $1 AND vendor_id = $2 AND service_id = $3
       AND service_description = $4
     ORDER BY id
     LIMIT 1
     FOR UPDATE`,
    [eventId, vendorId, serviceId, serviceDescription],
  );
  if (existing.rows[0]) return existing.rows[0].id;

  const inserted = await client.query(
    `INSERT INTO bookings
       (event_id, vendor_id, service_id, service_description, quoted_amount,
        currency, status, scheduled_date)
     VALUES ($1, $2, $3, $4, $5, 'ETB', 'accepted', $6)
     RETURNING id`,
    [eventId, vendorId, serviceId, serviceDescription, amount, scheduledDate],
  );
  return inserted.rows[0].id;
}

async function ensureBookingNotifications(client, bookingId, customerId, providerUserId) {
  const notifications = [
    {
      userId: customerId,
      title: 'Sample booking confirmed',
      message: 'A sample provider booking is ready to review.',
      audience: 'customer',
    },
    {
      userId: providerUserId,
      title: 'Sample booking received',
      message: 'A sample event booking has been added to your dashboard.',
      audience: 'provider',
    },
  ];

  for (const notification of notifications) {
    const key = `eventhub-seed:booking:${bookingId}:${notification.audience}`;
    const inserted = await client.query(
      `INSERT INTO notifications
         (user_id, title, message, status, notification_type, related_entity_type,
          related_entity_id, idempotency_key, delivery_channel, delivery_status)
       VALUES ($1, $2, $3, 'sent', 'booking_update', 'booking', $4, $5, 'in_app', 'delivered')
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [notification.userId, notification.title, notification.message, String(bookingId), key],
    );
    if (inserted.rows[0]) {
      await client.query(
        `INSERT INTO notification_history (notification_id, actor_id, action, details)
         VALUES ($1, $2, 'created', $3::jsonb)`,
        [
          inserted.rows[0].id,
          customerId,
          JSON.stringify({ source: 'eventhub_seed', booking_id: String(bookingId) }),
        ],
      );
    }
  }
}

async function seedRecords(client, accounts, passwordHashes) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('eventhub-seed-v1'))");
  const roleResult = await client.query(
    `SELECT id, LOWER(name) AS normalized_name, is_admin
     FROM roles
     WHERE is_active = TRUE`,
  );
  const roleIds = new Map();
  for (const role of roleResult.rows) {
    if (role.is_admin || ['admin', 'administrator'].includes(role.normalized_name)) {
      roleIds.set('admin', role.id);
    } else {
      roleIds.set(role.normalized_name, role.id);
    }
  }
  const requiredRoles = ['admin', 'customer', 'provider'];
  for (const requiredRole of requiredRoles) {
    if (!roleIds.has(requiredRole)) {
      throw new SeedDataError('A required active role is missing; apply the PostgreSQL migrations first.');
    }
  }

  const users = {};
  for (let index = 0; index < accounts.length; index += 1) {
    const account = accounts[index];
    users[account.role] = await ensureSeedUser(
      client,
      account,
      passwordHashes[index],
      roleIds.get(account.role),
    );
  }

  const categories = new Map();
  for (const category of SAMPLE_CATEGORIES) {
    categories.set(category.name, await ensureServiceCategory(client, category));
  }

  const vendorProfile = await ensureVendorProfile(
    client,
    users.provider,
    categories.get('Catering'),
  );
  const services = {};
  const serviceDefinitions = [
    {
      key: 'catering',
      category: 'Catering',
      title: 'Sample Event Catering',
      description: 'Seasonal buffet catering for private and corporate events.',
      price: 25000,
    },
    {
      key: 'photography',
      category: 'Photography',
      title: 'Sample Event Photography',
      description: 'Professional event photography coverage.',
      price: 12000,
    },
    {
      key: 'rentals',
      category: 'Event Rentals',
      title: 'Sample Event Equipment Rental',
      description: 'Tables, seating, and event equipment rental.',
      price: 8000,
    },
  ];
  for (const service of serviceDefinitions) {
    services[service.key] = await ensureService(
      client,
      vendorProfile.id,
      categories.get(service.category),
      service,
    );
  }

  const events = [];
  for (const event of SAMPLE_EVENTS) {
    events.push(await ensureEvent(client, users.provider, event));
  }

  const bookings = [
    await ensureBooking(client, {
      eventId: events[0],
      vendorId: vendorProfile.id,
      serviceId: services.photography,
      serviceDescription: 'Sample Event Photography',
      amount: 12000,
      scheduledDate: new Date(Date.now() + SAMPLE_EVENTS[0].daysFromNow * 24 * 60 * 60 * 1000),
    }),
    await ensureBooking(client, {
      eventId: events[1],
      vendorId: vendorProfile.id,
      serviceId: services.catering,
      serviceDescription: 'Sample Event Catering',
      amount: 25000,
      scheduledDate: new Date(Date.now() + SAMPLE_EVENTS[1].daysFromNow * 24 * 60 * 60 * 1000),
    }),
  ];

  for (const bookingId of bookings) {
    await ensureBookingNotifications(client, bookingId, users.customer, users.provider);
  }
}

export async function runSeed({ environment = process.env } = {}) {
  const accounts = readSeedConfiguration(environment);
  const testEnvironment = await loadNeonTestEnvironment({ environment });
  const database = createPostgresDatabase(testEnvironment);
  let client;

  try {
    const identity = await database.verifyRuntimeConnection();
    if (identity.database_name !== 'eventhub') {
      throw new SeedDataError('The seed script may only run against the isolated eventhub test database.');
    }

    const passwordHashes = await hashSeedPasswords(accounts);
    client = await database.runtimePool.connect();
    let transactionStarted = false;
    try {
      await client.query('BEGIN');
      transactionStarted = true;
      await seedRecords(client, accounts, passwordHashes);
      await client.query('COMMIT');
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            'The seed transaction failed and its rollback could not be completed.',
          );
        }
      }
      throw error;
    } finally {
      client.release();
      client = null;
    }

    console.log('Neon test database identity verified.');
    console.log(
      'Seed transaction committed: Admin, Customer, Provider, sample categories, services, events, bookings, and notifications.',
    );
  } finally {
    if (client) client.release();
    await database.close();
  }
}

function isSafeSeedError(error) {
  return error instanceof SeedConfigurationError
    || error instanceof SeedDataError
    || error instanceof AggregateError;
}

async function main() {
  try {
    await runSeed();
  } catch (error) {
    const message = isSafeSeedError(error)
      ? error.message
      : formatPostgresError(error);
    const failureCode = error instanceof SeedConfigurationError
      ? 'SEED_CONFIG_INVALID'
      : error instanceof SeedDataError
        ? 'SEED_DATA_INVALID'
        : error instanceof AggregateError
          ? 'SEED_TRANSACTION_FAILED'
          : getPostgresFailureCode(error);
    console.error(`Neon seed failed [${failureCode}]: ${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
