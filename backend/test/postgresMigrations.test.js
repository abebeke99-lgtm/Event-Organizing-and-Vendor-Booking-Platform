import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runPostgresMigrations, splitPostgresSqlStatements } from '../src/lib/postgresMigrate.js';

test('standard migration command selects PostgreSQL and fails closed without its connection URL', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/migrate.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: backendDirectory,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_DIALECT: 'postgres',
      DATABASE_URL: '',
      DIRECT_URL: '',
      DB_SSL: 'true',
      NODE_ENV: 'test',
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /PostgreSQL migration failed \[DB_CONFIG_INVALID\]: .*DATABASE_URL is required/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /ECONNREFUSED|MySQL/);
});

test('standard migration command rejects MySQL rather than loading its migration path', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/migrate.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: backendDirectory,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_DIALECT: 'mysql',
      DATABASE_URL: '',
      DIRECT_URL: '',
      NODE_ENV: 'test',
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /DB_DIALECT must be postgres/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /mysql2|MySQL migration/);
});

test('isolated Neon migration script refuses to run without explicit target and authorization', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/migrate-neon-test.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const invalidArguments = [
    [],
    ['--target=isolated-neon-eventhub', '--target=isolated-neon-eventhub'],
    ['--target=wrong-database', '--authorize-allowlisted-migrations'],
    ['--target=isolated-neon-eventhub'],
  ];

  for (const arguments_ of invalidArguments) {
    const result = spawnSync(process.execPath, [scriptPath, ...arguments_], {
      cwd: backendDirectory,
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'test' },
    });

    assert.equal(result.status, 2);
    assert.match(result.stderr, /Refusing Neon test migrations/);
    assert.match(result.stderr, /--target=isolated-neon-eventhub/);
    assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /PostgreSQL operation failed|ECONNREFUSED/);
  }
});

test('posts migration script requires the approved Neon target and additive migration authorization', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/migrate-posts.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: backendDirectory,
    encoding: 'utf8',
    env: { ...process.env, NODE_ENV: 'test' },
  });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Refusing to apply the posts migration/);
  assert.match(result.stderr, /one approved --target/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /PostgreSQL operation failed|ECONNREFUSED/);
});

test('database initialization selects PostgreSQL migrations without loading the MySQL schema path', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/db-init.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: backendDirectory,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_DIALECT: 'postgres',
      DATABASE_URL: '',
      DIRECT_URL: '',
      DB_SSL: 'true',
      NODE_ENV: 'test',
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /PostgreSQL initialization failed \[DB_CONFIG_INVALID\]: .*DATABASE_URL is required/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /ECONNREFUSED|MySQL|Applied idempotent schema\.sql/);
});

test('database health check validates PostgreSQL configuration without trying MySQL', () => {
  const scriptPath = fileURLToPath(new URL('../scripts/check-db.js', import.meta.url));
  const backendDirectory = fileURLToPath(new URL('../', import.meta.url));
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: backendDirectory,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_DIALECT: 'postgres',
      DATABASE_URL: '',
      DIRECT_URL: '',
      DB_SSL: 'true',
      NODE_ENV: 'test',
    },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /FAIL PostgreSQL configuration: DATABASE_URL is required/);
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /ECONNREFUSED|MySQL/);
});

test('PostgreSQL SQL splitter preserves semicolons in strings and dollar-quoted bodies', () => {
  const statements = splitPostgresSqlStatements(`
    SELECT 'left;right', "a;b";
    CREATE FUNCTION f() RETURNS void AS $body$
    BEGIN
      PERFORM ';';
    END;
    $body$ LANGUAGE plpgsql;
    DO $$ BEGIN PERFORM 1; PERFORM 2; END $$;
  `);
  assert.equal(statements.length, 3);
  assert.match(statements[1], /PERFORM ';';/);
  assert.match(statements[2], /PERFORM 1; PERFORM 2;/);
});

test('full feature schema is additive and defines every legacy application table', async () => {
  const initial = await readFile(new URL('../postgres/migrations/001_initial_schema.sql', import.meta.url), 'utf8');
  const extension = await readFile(new URL('../postgres/migrations/002_full_feature_schema.sql', import.meta.url), 'utf8');
  const tables = new Set(
    [...`${initial}\n${extension}`.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+([a-z_]+)/gi)]
      .map((match) => match[1]),
  );
  assert.equal(tables.size, 51);
  assert.match(extension, /ADD COLUMN IF NOT EXISTS/);
  assert.doesNotMatch(extension, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('initial PostgreSQL schema uses PostgreSQL types, constraints, and identity keys', async () => {
  const sql = await readFile(new URL('../postgres/migrations/001_initial_schema.sql', import.meta.url), 'utf8');

  assert.match(sql, /GENERATED BY DEFAULT AS IDENTITY/);
  assert.match(sql, /NUMERIC\(12,\s*2\)/);
  assert.match(sql, /TIMESTAMPTZ/);
  assert.match(sql, /JSONB NOT NULL/);
  assert.match(sql, /ON CONFLICT/);
  assert.match(sql, /REFERENCES users\(id\)/);
  assert.match(sql, /CHECK \(rating BETWEEN 1 AND 5\)/);
  assert.doesNotMatch(sql, /AUTO_INCREMENT|UNSIGNED|ENGINE\s*=\s*InnoDB|ON DUPLICATE KEY|INSERT IGNORE|MEDIUMBLOB|LONGBLOB/i);
});

test('homepage content migration is additive and stores durable image metadata', async () => {
  const sql = await readFile(new URL('../postgres/migrations/026_homepage_content.sql', import.meta.url), 'utf8');

  assert.match(sql, /CREATE TABLE homepage_content/);
  assert.match(sql, /image_data BYTEA/);
  assert.match(sql, /image_url TEXT/);
  assert.match(sql, /image_sha256 CHAR\(64\)/);
  assert.match(sql, /CHECK \(status IN \('draft', 'published', 'archived'\)\)/);
  assert.match(sql, /ON DELETE SET NULL/);
  assert.match(sql, /CREATE INDEX idx_homepage_content_public/);
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('vendor dashboard permissions are assigned only to active vendor roles', async () => {
  const sql = await readFile(new URL('../postgres/migrations/008_vendor_dashboard_permissions.sql', import.meta.url), 'utf8');

  assert.match(sql, /'services\.manage_own'/);
  assert.match(sql, /WHERE LOWER\(r\.name\) = 'vendor' AND r\.is_active = TRUE/);
  assert.match(sql, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
});

test('payment status width accommodates every PostgreSQL payment state without removing data', async () => {
  const sql = await readFile(new URL('../postgres/migrations/009_payment_status_width.sql', import.meta.url), 'utf8');

  assert.match(sql, /ALTER TABLE payments\s+ALTER COLUMN status TYPE VARCHAR\(24\)/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('customer permissions are granted idempotently only to active customer roles', async () => {
  const sql = await readFile(new URL('../postgres/migrations/010_customer_dashboard_permissions.sql', import.meta.url), 'utf8');

  assert.match(sql, /'favorites\.manage_own'/);
  assert.match(sql, /'messages\.view_own'/);
  assert.match(sql, /'notifications\.view_own'/);
  assert.match(sql, /'reviews\.create'/);
  assert.match(sql, /WHERE LOWER\(r\.name\) = 'customer'\s+AND r\.is_active = TRUE/);
  assert.match(sql, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
});

test('username authentication migration is additive and enforces case-insensitive uniqueness', async () => {
  const sql = await readFile(new URL('../postgres/migrations/019_usernames_and_terms_acceptance.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseCheck = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(sql, /ADD COLUMN IF NOT EXISTS username VARCHAR\(32\)/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ/i);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower\s+ON users \(LOWER\(username\)\)\s+WHERE username IS NOT NULL/i);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
  assert.match(migrationScript, /'019_usernames_and_terms_acceptance\.sql'/);
  assert.match(databaseCheck, /'username', 'terms_accepted_at'/);
  assert.match(databaseCheck, /uq_users_username_lower/);
});

test('optional registration details migration allows absent names and emails without dropping data', async () => {
  const migration = await readFile(new URL('../postgres/migrations/031_optional_registration_details.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /ALTER COLUMN full_name DROP NOT NULL/i);
  assert.match(migration, /ALTER COLUMN email DROP NOT NULL/i);
  assert.match(migrationScript, /'031_optional_registration_details\.sql'/);
  assert.doesNotMatch(migration, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('phone uniqueness migration canonicalizes Ethiopian mobile numbers and enforces uniqueness', async () => {
  const migration = await readFile(new URL('../postgres/migrations/032_unique_user_phone.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /normalized\.phone ~ '\^09\[0-9\]\{8\}\$'/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone/);
  assert.match(migrationScript, /'032_unique_user_phone\.sql'/);
  assert.match(databaseChecker, /indexname = 'uq_users_phone'/);
  assert.match(databaseChecker, /'032_unique_user_phone\.sql'/);
  assert.doesNotMatch(migration, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('email verification migration adds its column before backfill and is enabled for isolated Neon validation', async () => {
  const migration = await readFile(new URL('../postgres/migrations/033_account_email_verification.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const addColumnIndex = migration.indexOf('ADD COLUMN IF NOT EXISTS email_verified');
  const backfillIndex = migration.indexOf('UPDATE users');

  assert.ok(addColumnIndex >= 0 && addColumnIndex < backfillIndex);
  assert.match(migration, /email_verified BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(migration, /WHERE status = 'active' AND email_verified = FALSE/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS account_verification_otps/i);
  assert.match(migration, /REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /CHECK \(attempts BETWEEN 0 AND 5\)/i);
  assert.match(migration, /idx_account_verification_otps_user_created/i);
  assert.match(migration, /idx_account_verification_otps_expiry/i);
  assert.match(migrationScript, /'033_account_email_verification\.sql'/);
  assert.match(databaseChecker, /'033_account_email_verification\.sql'/);
  assert.match(schema, /'account_verification_otps'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('R2 metadata migration keeps object metadata constrained and is enabled for isolated Neon validation', async () => {
  const migration = await readFile(new URL('../postgres/migrations/034_r2_file_metadata.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS profile_photo_object_key TEXT/i);
  assert.match(migration, /ALTER TABLE vendor_media[\s\S]*ADD COLUMN IF NOT EXISTS object_key TEXT/i);
  assert.match(migration, /ALTER COLUMN content DROP NOT NULL/i);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_vendor_media_object_key/i);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS idx_vendor_documents_object_key/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS event_media/i);
  assert.match(migration, /REFERENCES events\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /REFERENCES users\(id\) ON DELETE RESTRICT/i);
  assert.match(migration, /CHECK \(file_size BETWEEN 1 AND 5242880\)/i);
  assert.match(migrationScript, /'034_r2_file_metadata\.sql'/);
  assert.match(databaseChecker, /'034_r2_file_metadata\.sql'/);
  assert.match(schema, /'event_media'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('notification socket migration has a replaceable trigger and is enabled for isolated Neon validation', async () => {
  const migration = await readFile(new URL('../postgres/migrations/035_notification_socket_delivery.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE OR REPLACE FUNCTION notify_eventhub_notification_insert/i);
  assert.match(migration, /IF NEW\.user_id IS NOT NULL THEN/i);
  assert.match(migration, /PERFORM pg_notify\(/i);
  assert.match(migration, /DROP TRIGGER IF EXISTS notifications_socket_delivery ON notifications/i);
  assert.match(migration, /AFTER INSERT ON notifications/i);
  assert.match(migrationScript, /'035_notification_socket_delivery\.sql'/);
  assert.match(databaseChecker, /'035_notification_socket_delivery\.sql'/);
  assert.match(databaseChecker, /notifications_socket_delivery/);
  assert.match(databaseChecker, /notify_eventhub_notification_insert/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('office location migration is additive and included in PostgreSQL schema validation', async () => {
  const migration = await readFile(new URL('../postgres/migrations/037_eventhub_office_location.sql', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../scripts/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE eventhub_office_location/i);
  assert.match(migration, /latitude DOUBLE PRECISION NOT NULL CHECK \(latitude BETWEEN -90 AND 90\)/i);
  assert.match(migration, /longitude DOUBLE PRECISION NOT NULL CHECK \(longitude BETWEEN -180 AND 180\)/i);
  assert.match(migration, /is_published BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(migration, /eventhub_office_location_set_updated_at/i);
  assert.match(schema, /'eventhub_office_location'/);
  assert.match(migrationScript, /'037_eventhub_office_location\.sql'/);
  assert.match(databaseChecker, /'037_eventhub_office_location\.sql'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('guest RSVP migration is additive, retains token privacy, and is enabled for isolated Neon testing', async () => {
  const sql = await readFile(new URL('../postgres/migrations/023_event_guest_rsvps.sql', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const route = await readFile(new URL('../src/routes/postgresEventGuests.js', import.meta.url), 'utf8');

  assert.match(sql, /CREATE TABLE IF NOT EXISTS event_guests/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS event_guest_rsvp_history/i);
  assert.match(sql, /REFERENCES events\(id\) ON DELETE CASCADE/i);
  assert.match(sql, /uq_event_guests_event_email/i);
  assert.match(sql, /idx_event_guest_rsvp_history_guest/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(schema, /'event_guests'/);
  assert.match(schema, /'event_guest_rsvp_history'/);
  assert.match(migrationScript, /'023_event_guest_rsvps\.sql'/);
  assert.match(migrationScript, /migrationPool: database\.runtimePool/);
  assert.match(route, /invitation_token_hash/);
  assert.match(route, /hashToken\(token\.data\)/);
});

test('payment checkout migration adds only reconciliation fields and is enabled for isolated Neon testing', async () => {
  const sql = await readFile(new URL('../postgres/migrations/024_payment_checkout_reconciliation.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(sql, /ADD COLUMN IF NOT EXISTS checkout_url TEXT/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS provider_transaction_id VARCHAR\(190\)/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_payments_booking_status/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migrationScript, /'024_payment_checkout_reconciliation\.sql'/);
});

test('payment confirmation migration preserves booking records and permits application statuses', async () => {
  const sql = await readFile(new URL('../postgres/migrations/025_booking_payment_confirmation_status.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(sql, /DROP CONSTRAINT IF EXISTS bookings_status_check/i);
  assert.match(sql, /'confirmed'/);
  assert.match(sql, /'in_progress'/);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migrationScript, /'025_booking_payment_confirmation_status\.sql'/);
});

test('homepage content migration is included and verified for isolated Neon testing', async () => {
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migrationScript, /'026_homepage_content\.sql'/);
  assert.match(migrationScript, /!publicTableNames\.includes\('homepage_content'\)/);
});

test('featured homepage content migration backfills published records and is enabled for isolated Neon testing', async () => {
  const migration = await readFile(new URL('../postgres/migrations/027_homepage_content_featured.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN is_featured BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(migration, /WHERE status = 'published'[\s\S]*published_at <= NOW\(\)[\s\S]*image_data IS NOT NULL/i);
  assert.match(migration, /CREATE INDEX idx_homepage_content_featured/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'027_homepage_content_featured\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('027_homepage_content_featured\.sql'\)/);
});

test('posts migration seeds public updates and is included in isolated Neon verification', async () => {
  const migration = await readFile(new URL('../postgres/migrations/028_posts.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../scripts/migrate-neon-test.js', import.meta.url), 'utf8');
  const seedTitles = [
    'Welcome to EventHub',
    'Plan your celebration with confidence',
    'Meet the local vendors making moments memorable',
    'A fresh season of event inspiration',
    'Celebrate the people behind every great event',
    'Explore seasonal offers on EventHub',
  ];

  assert.match(migration, /CREATE TABLE posts/i);
  assert.match(migration, /REFERENCES users\(id\) ON DELETE SET NULL/i);
  assert.match(migration, /CREATE INDEX idx_posts_status_featured_published/i);
  assert.match(migration, /CREATE INDEX idx_posts_category/i);
  for (const title of seedTitles) assert.ok(migration.includes(`'${title}'`), `missing seed post: ${title}`);
  assert.equal((migration.match(/'published',\s*TRUE,/g) || []).length, 2);
  assert.match(migration, /FROM \(VALUES[\s\S]*\) AS seed\(title, description, summary, category, image_url, status, is_featured, published_at\)\s+WHERE NOT EXISTS\s+\(\s+SELECT 1\s+FROM posts existing\s+WHERE existing\.title = seed\.title\s+AND existing\.category = seed\.category\s+\)/i);
  assert.doesNotMatch(migration, /\bAUTO_INCREMENT\b|\bON DUPLICATE KEY\b|\bENGINE\s*=/i);
  assert.match(migrationScript, /'028_posts\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('028_posts\.sql'\)/);
  assert.match(migrationScript, /!publicTableNames\.includes\('posts'\)/);
});

test('PostgreSQL migration runner sorts files and records successful migrations transactionally', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'eventhub-pg-migrations-'));
  const statements = [];
  try {
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, '002_second.sql'), 'CREATE TABLE second_table(id INTEGER);');
    await writeFile(join(directory, '001_first.sql'), 'CREATE TABLE first_table(id INTEGER);');
    await writeFile(join(directory, 'not-a-migration.sql'), 'INVALID SQL');
    const database = {
      migrationPool: {},
      async inTransaction(work, pool) {
        assert.strictEqual(pool, this.migrationPool);
        const client = {
          async query(sql, values = []) {
            statements.push({ sql, values });
            if (sql.startsWith('SELECT migration_name')) {
              return { rowCount: 0, rows: [] };
            }
            return { rowCount: 1, rows: [] };
          },
        };
        return work(client);
      },
    };

    assert.deepEqual(await runPostgresMigrations(database, { directory }), ['001_first.sql', '002_second.sql']);
    assert.deepEqual(
      statements.filter(({ sql }) => sql.startsWith('INSERT INTO schema_migrations'))
        .map(({ values }) => values[0]),
      ['001_first.sql', '002_second.sql'],
    );
    assert.equal(statements.filter(({ sql }) => sql.startsWith('SELECT pg_advisory_xact_lock')).length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('PostgreSQL migration runner skips already-applied migrations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'eventhub-pg-applied-'));
  const statements = [];
  try {
    await writeFile(join(directory, '001_first.sql'), 'CREATE TABLE first_table(id INTEGER);');
    const database = {
      migrationPool: {},
      async inTransaction(work) {
        return work({
          async query(sql) {
            statements.push(sql);
            if (sql.startsWith('SELECT migration_name')) {
              return { rowCount: 1, rows: [{ migration_name: '001_first.sql' }] };
            }
            return { rowCount: 1, rows: [] };
          },
        });
      },
    };
    assert.deepEqual(await runPostgresMigrations(database, { directory }), []);
    assert.equal(statements.includes('CREATE TABLE first_table(id INTEGER);'), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('PostgreSQL migration runner applies only explicitly approved migrations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'eventhub-pg-approved-'));
  const executed = [];
  try {
    await writeFile(join(directory, '001_approved.sql'), 'CREATE TABLE approved_table(id INTEGER);');
    await writeFile(join(directory, '002_unapproved.sql'), 'CREATE TABLE unapproved_table(id INTEGER);');
    const database = {
      migrationPool: {},
      async inTransaction(work) {
        return work({
          async query(sql) {
            if (sql.startsWith('SELECT migration_name')) return { rowCount: 0, rows: [] };
            executed.push(sql);
            return { rowCount: 1, rows: [] };
          },
        });
      },
    };

    assert.deepEqual(
      await runPostgresMigrations(database, { directory, allowedMigrations: ['001_approved.sql'] }),
      ['001_approved.sql'],
    );
    assert.ok(executed.includes('CREATE TABLE approved_table(id INTEGER)'));
    assert.equal(executed.includes('CREATE TABLE unapproved_table(id INTEGER)'), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
