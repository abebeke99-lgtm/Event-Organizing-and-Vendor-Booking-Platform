import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runPostgresMigrations, splitPostgresSqlStatements } from '../src/lib/postgresMigrate.js';

test('standard migration command selects PostgreSQL and fails closed without its connection URL', () => {
  const scriptPath = fileURLToPath(new URL('../../scripts/database/migrate.js', import.meta.url));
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
  const scriptPath = fileURLToPath(new URL('../../scripts/database/migrate.js', import.meta.url));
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

test('dashboard tasks migration is rerunnable and preserves owner-scoped task records', async () => {
  const migration = await readFile(new URL('../src/database/migrations/054_dashboard_tasks.sql', import.meta.url), 'utf8');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS dashboard_tasks/i);
  assert.match(migration, /user_id BIGINT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /CHECK \(status IN \('open', 'completed'\)\)/i);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('isolated Neon migration script refuses to run without explicit target and authorization', () => {
  const scriptPath = fileURLToPath(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url));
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
  const scriptPath = fileURLToPath(new URL('../../scripts/database/migrate-posts.js', import.meta.url));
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
  const scriptPath = fileURLToPath(new URL('../../scripts/database/db-init.js', import.meta.url));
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
  const scriptPath = fileURLToPath(new URL('../../scripts/database/check-db.js', import.meta.url));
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
  const initial = await readFile(new URL('../src/database/migrations/001_initial_schema.sql', import.meta.url), 'utf8');
  const extension = await readFile(new URL('../src/database/migrations/002_full_feature_schema.sql', import.meta.url), 'utf8');
  const tables = new Set(
    [...`${initial}\n${extension}`.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+([a-z_]+)/gi)]
      .map((match) => match[1]),
  );
  assert.equal(tables.size, 51);
  assert.match(extension, /ADD COLUMN IF NOT EXISTS/);
  assert.doesNotMatch(extension, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('initial PostgreSQL schema uses PostgreSQL types, constraints, and identity keys', async () => {
  const sql = await readFile(new URL('../src/database/migrations/001_initial_schema.sql', import.meta.url), 'utf8');

  assert.match(sql, /GENERATED BY DEFAULT AS IDENTITY/);
  assert.match(sql, /NUMERIC\(12,\s*2\)/);
  assert.match(sql, /TIMESTAMPTZ/);
  assert.match(sql, /JSONB NOT NULL/);
  assert.match(sql, /ON CONFLICT/);
  assert.match(sql, /REFERENCES users\(id\)/);
  assert.match(sql, /CHECK \(rating BETWEEN 1 AND 5\)/);
  assert.doesNotMatch(sql, /AUTO_INCREMENT|UNSIGNED|ENGINE\s*=\s*InnoDB|ON DUPLICATE KEY|INSERT IGNORE|MEDIUMBLOB|LONGBLOB/i);
});

test('provider event attendance migration is additive and has a narrowly scoped rollback', async () => {
  const migration = await readFile(new URL('../src/database/migrations/087_provider_event_attendance.sql', import.meta.url), 'utf8');
  const rollback = await readFile(new URL('../src/database/migrations/087_provider_event_attendance.down.sql', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS event_ticket_attendance/i);
  assert.match(migration, /booking_id BIGINT PRIMARY KEY REFERENCES event_ticket_bookings\(id\) ON DELETE RESTRICT/i);
  assert.match(migration, /checked_in_by BIGINT REFERENCES users\(id\) ON DELETE SET NULL/i);
  assert.match(migration, /checked_out_by BIGINT REFERENCES users\(id\) ON DELETE SET NULL/i);
  assert.match(migration, /CHECK \(checked_out_at IS NULL OR checked_in_at IS NOT NULL\)/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(rollback, /^DROP TABLE IF EXISTS event_ticket_attendance;/i);
  assert.doesNotMatch('087_provider_event_attendance.down.sql', /^\d{3}_[a-z0-9_]+\.sql$/i);
});

test('product marketplace migration is additive and preserves payment, quote, order, and inventory relationships', async () => {
  const migration = await readFile(new URL('../src/database/migrations/088_product_marketplace.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS products/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_variants/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_requests/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_quotations/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_orders/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_order_items/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS product_stock_movements/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES product_orders/i);
  assert.match(migration, /payments_exactly_one_purchasable_target/i);
  assert.match(migrationScript, /'088_product_marketplace\.sql'/);
  assert.match(databaseChecker, /'088_product_marketplace\.sql'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('provider event archival migration preserves event and dependent records', async () => {
  const migration = await readFile(new URL('../src/database/migrations/089_provider_event_archival.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ/i);
  assert.match(migrationScript, /'089_provider_event_archival\.sql'/);
  assert.match(databaseChecker, /'089_provider_event_archival\.sql'/);
  assert.doesNotMatch(migration, /\bDROP\b|\bTRUNCATE\b|\bDELETE\b/i);
});

test('customer profile address migration is allowlisted and verified for isolated Neon', async () => {
  const migration = await readFile(new URL('../src/database/migrations/090_customer_profile_address.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.doesNotMatch(migration, /\bDROP\b|\bTRUNCATE\b|\bDELETE\b/i);
  assert.match(migrationScript, /'090_customer_profile_address\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('090_customer_profile_address\.sql'\)/);
  assert.match(databaseChecker, /'090_customer_profile_address\.sql'/);
});

test('homepage content migration is additive and stores durable image metadata', async () => {
  const sql = await readFile(new URL('../src/database/migrations/026_homepage_content.sql', import.meta.url), 'utf8');

  assert.match(sql, /CREATE TABLE homepage_content/);
  assert.match(sql, /image_data BYTEA/);
  assert.match(sql, /image_url TEXT/);
  assert.match(sql, /image_sha256 CHAR\(64\)/);
  assert.match(sql, /CHECK \(status IN \('draft', 'published', 'archived'\)\)/);
  assert.match(sql, /ON DELETE SET NULL/);
  assert.match(sql, /CREATE INDEX idx_homepage_content_public/);
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('managed content category migration preserves existing records and is enabled for Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/064_admin_content_categories.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE content_categories/i);
  assert.match(migration, /CREATE UNIQUE INDEX content_categories_normalized_name_idx/i);
  assert.match(migration, /INSERT INTO content_categories \(name\)[\s\S]*FROM posts[\s\S]*FROM homepage_content/i);
  assert.match(migration, /DROP CONSTRAINT IF EXISTS homepage_content_category_check/i);
  assert.match(migration, /ALTER COLUMN category TYPE VARCHAR\(120\)/i);
  assert.match(migrationScript, /'064_admin_content_categories\.sql'/);
  assert.match(databaseChecker, /'064_admin_content_categories\.sql'/);
  assert.match(schema, /'content_categories'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('admin loyalty programs migration is additive and enabled for Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/065_admin_loyalty_programs.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE loyalty_programs/i);
  assert.match(migration, /loyalty_programs_normalized_name_idx/i);
  assert.match(migration, /'loyalty\.view'[\s\S]*'loyalty\.create'[\s\S]*'loyalty\.edit'/);
  assert.match(migrationScript, /'065_admin_loyalty_programs\.sql'/);
  assert.match(databaseChecker, /'065_admin_loyalty_programs\.sql'/);
  assert.match(schema, /'loyalty_programs'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('notification campaign migration preserves existing notifications and is enabled for Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/066_admin_notification_campaigns.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE notification_campaigns/i);
  assert.match(migration, /ADD COLUMN campaign_id BIGINT REFERENCES notification_campaigns/i);
  assert.match(migration, /notification_campaigns_status_schedule_idx/i);
  assert.match(migrationScript, /'066_admin_notification_campaigns\.sql'/);
  assert.match(databaseChecker, /'066_admin_notification_campaigns\.sql'/);
  assert.match(schema, /'notification_campaigns'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('admin notification settings migration creates the email queue and is allowed on isolated Neon TEST', async () => {
  const migration = await readFile(new URL('../src/database/migrations/075_admin_notification_settings.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS notification_email_queue/i);
  assert.match(migration, /REFERENCES notification_delivery_log\(id\) ON DELETE CASCADE/i);
  assert.match(migrationScript, /'075_admin_notification_settings\.sql'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('provider quote permission repair is idempotent and allowed on isolated Neon TEST', async () => {
  const migration = await readFile(new URL('../src/database/migrations/077_restore_provider_quote_permission.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /VALUES\s*\('quotes\.manage_own'/i);
  assert.match(migration, /LOWER\(TRIM\(provider\.name\)\)\s*=\s*'provider'/i);
  assert.match(migration, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/i);
  assert.match(migrationScript, /'077_restore_provider_quote_permission\.sql'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('admin loyalty points migration is additive and enabled for Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/067_admin_loyalty_points.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE loyalty_points_accounts/i);
  assert.match(migration, /CREATE TABLE loyalty_points_transactions/i);
  assert.match(migration, /loyalty_points_transactions_user_created_idx/i);
  assert.match(migration, /'loyalty\.adjust'/);
  assert.match(migrationScript, /'067_admin_loyalty_points\.sql'/);
  assert.match(databaseChecker, /'067_admin_loyalty_points\.sql'/);
  assert.match(databaseChecker, /loyalty_points_accounts/);
  assert.match(databaseChecker, /loyalty_points_transactions_user_created_idx/);
  assert.match(schema, /'loyalty_points_accounts'/);
  assert.match(schema, /'loyalty_points_transactions'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('vendor dashboard permissions are assigned only to active vendor roles', async () => {
  const sql = await readFile(new URL('../src/database/migrations/008_vendor_dashboard_permissions.sql', import.meta.url), 'utf8');

  assert.match(sql, /'services\.manage_own'/);
  assert.match(sql, /WHERE LOWER\(r\.name\) = 'vendor' AND r\.is_active = TRUE/);
  assert.match(sql, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
});

test('payment status width accommodates every PostgreSQL payment state without removing data', async () => {
  const sql = await readFile(new URL('../src/database/migrations/009_payment_status_width.sql', import.meta.url), 'utf8');

  assert.match(sql, /ALTER TABLE payments\s+ALTER COLUMN status TYPE VARCHAR\(24\)/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('customer permissions are granted idempotently only to active customer roles', async () => {
  const sql = await readFile(new URL('../src/database/migrations/010_customer_dashboard_permissions.sql', import.meta.url), 'utf8');

  assert.match(sql, /'favorites\.manage_own'/);
  assert.match(sql, /'messages\.view_own'/);
  assert.match(sql, /'notifications\.view_own'/);
  assert.match(sql, /'reviews\.create'/);
  assert.match(sql, /WHERE LOWER\(r\.name\) = 'customer'\s+AND r\.is_active = TRUE/);
  assert.match(sql, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
});

test('provider consolidation preserves legacy records and never rewrites administrator assignments', async () => {
  const sql = await readFile(new URL('../src/database/migrations/044_main_role_mapping.sql', import.meta.url), 'utf8');
  const providerRoleSql = await readFile(new URL('../src/database/migrations/043_merge_organizer_vendor_to_provider.sql', import.meta.url), 'utf8');
  const oauthRoleSql = await readFile(new URL('../src/database/migrations/046_provider_oauth_role.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(sql, /ADD COLUMN IF NOT EXISTS main_role VARCHAR\(16\)/i);
  assert.match(sql, /THEN 'admin'/i);
  assert.match(sql, /THEN 'provider'/i);
  assert.match(sql, /THEN 'customer'/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_roles_main_role/i);
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bDROP\s+COLUMN\b/i);
  assert.match(providerRoleSql, /CREATE TABLE IF NOT EXISTS provider_role_migration_history/i);
  assert.match(providerRoleSql, /provider_assignment_preexisting BOOLEAN NOT NULL/i);
  assert.match(providerRoleSql, /INSERT INTO user_roles \(user_id, role_id\)/i);
  assert.match(providerRoleSql, /'bookings\.accept_own'/i);
  assert.match(providerRoleSql, /'quotes\.manage_own'/i);
  assert.match(providerRoleSql, /UPDATE roles\s+SET is_active = FALSE,\s+main_role = 'provider'/i);
  assert.match(providerRoleSql, /provider_assignment_preexisting/i);
  assert.match(providerRoleSql, /Multiple Provider role rows exist/i);
  assert.match(providerRoleSql, /administrative permissions; review before migration 043/i);
  assert.match(providerRoleSql, /Inactive legacy provider roles still have assignments/i);
  assert.doesNotMatch(providerRoleSql, /DELETE\s+FROM\s+(?:roles|role_permissions|permissions|users|events|vendor_profiles|bookings|payments)/i);
  assert.doesNotMatch(providerRoleSql, /UPDATE\s+roles[\s\S]*?SET[^;]*(?:is_admin|is_super_admin)[^;]*WHERE[\s\S]*?(?:admin|administrator)/i);
  assert.doesNotMatch(providerRoleSql, /LOWER\(TRIM\(name\)\)\s+IN\s*\([\s\S]*?'admin'[\s\S]*?\)\s*;/i);
  assert.match(oauthRoleSql, /CREATE TABLE IF NOT EXISTS oauth_registration_role_migration_history/i);
  assert.match(oauthRoleSql, /previous_registration_role/i);
  assert.match(oauthRoleSql, /SET registration_role = 'provider'/i);
  assert.match(oauthRoleSql, /registration_role IN \('customer', 'provider'\)/i);
  assert.doesNotMatch(oauthRoleSql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migrationScript, /'042_assign_admin_dashboard_view\.sql'/);
  assert.match(migrationScript, /'043_merge_organizer_vendor_to_provider\.sql'/);
  assert.match(migrationScript, /'044_main_role_mapping\.sql'/);
  assert.match(migrationScript, /'046_provider_oauth_role\.sql'/);
  assert.match(migrationScript, /'014_social_auth\.sql'/);
  assert.match(migrationScript, /'016_public_oauth_registration_roles\.sql'/);
  assert.match(databaseChecker, /'043_merge_organizer_vendor_to_provider\.sql'/);
  assert.match(databaseChecker, /'044_main_role_mapping\.sql'/);
  assert.match(databaseChecker, /'046_provider_oauth_role\.sql'/);
  assert.match(databaseChecker, /legacy_assignments/);
  assert.match(databaseChecker, /provider_permissions/);
});

test('username authentication migration is additive and enforces case-insensitive uniqueness', async () => {
  const sql = await readFile(new URL('../src/database/migrations/019_usernames_and_terms_acceptance.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseCheck = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(sql, /ADD COLUMN IF NOT EXISTS username VARCHAR\(32\)/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ/i);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower\s+ON users \(LOWER\(username\)\)\s+WHERE username IS NOT NULL/i);
  assert.doesNotMatch(sql, /DELETE\s+FROM|DROP\s+TABLE|TRUNCATE/i);
  assert.match(migrationScript, /'019_usernames_and_terms_acceptance\.sql'/);
  assert.match(databaseCheck, /'username', 'terms_accepted_at'/);
  assert.match(databaseCheck, /uq_users_username_lower/);
});

test('optional registration details migration allows absent names and emails without dropping data', async () => {
  const migration = await readFile(new URL('../src/database/migrations/031_optional_registration_details.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /ALTER COLUMN full_name DROP NOT NULL/i);
  assert.match(migration, /ALTER COLUMN email DROP NOT NULL/i);
  assert.match(migrationScript, /'031_optional_registration_details\.sql'/);
  assert.doesNotMatch(migration, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('phone uniqueness migration canonicalizes Ethiopian mobile numbers and enforces uniqueness', async () => {
  const migration = await readFile(new URL('../src/database/migrations/032_unique_user_phone.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /normalized\.phone ~ '\^0\[79\]\[0-9\]\{8\}\$'/);
  assert.match(migration, /normalized\.phone ~ '\^251\[79\]\[0-9\]\{8\}\$'/);
  assert.match(migration, /regexp_replace\(phone, '\[\[:space:\]\.\(\)-\]'/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone/);
  assert.match(migrationScript, /'032_unique_user_phone\.sql'/);
  assert.match(databaseChecker, /indexname = 'uq_users_phone'/);
  assert.match(databaseChecker, /'032_unique_user_phone\.sql'/);
  assert.doesNotMatch(migration, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
});

test('email verification migrations support OTPs and links on isolated Neon', async () => {
  const migration = await readFile(new URL('../src/database/migrations/033_account_email_verification.sql', import.meta.url), 'utf8');
  const verificationLinkMigration = await readFile(new URL('../src/database/migrations/055_account_verification_link_tokens.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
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
  assert.match(verificationLinkMigration, /ADD COLUMN IF NOT EXISTS verification_token_hash CHAR\(64\)/i);
  assert.match(migrationScript, /'055_account_verification_link_tokens\.sql'/);
  assert.match(migrationScript, /column_name = 'verification_token_hash'/);
  assert.match(databaseChecker, /'055_account_verification_link_tokens\.sql'/);
  assert.match(databaseChecker, /column_name = 'verification_token_hash'/);
  assert.doesNotMatch(verificationLinkMigration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('platform email-change verification schema is registered for isolated Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/056_account_email_change_otp_challenges.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS account_email_change_otp_challenges/i);
  assert.match(migration, /user_id BIGINT NOT NULL UNIQUE REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /pending_email VARCHAR\(254\) NOT NULL UNIQUE/i);
  assert.match(migration, /failed_attempts SMALLINT NOT NULL DEFAULT 0/i);
  assert.match(migrationScript, /'056_account_email_change_otp_challenges\.sql'/);
  assert.match(databaseChecker, /'056_account_email_change_otp_challenges\.sql'/);
  assert.match(databaseChecker, /actualTables\.has\('account_email_change_otp_challenges'\)/);
  assert.match(schema, /'account_email_change_otp_challenges'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('R2 metadata migration keeps object metadata constrained and is enabled for isolated Neon validation', async () => {
  const migration = await readFile(new URL('../src/database/migrations/034_r2_file_metadata.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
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
  const migration = await readFile(new URL('../src/database/migrations/035_notification_socket_delivery.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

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
  const migration = await readFile(new URL('../src/database/migrations/037_eventhub_office_location.sql', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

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

test('dynamic RBAC migration defines permissions without promoting ordinary Admin roles', async () => {
  const migration = await readFile(new URL('../src/database/migrations/038_dynamic_admin_rbac.sql', import.meta.url), 'utf8');
  const safeBootstrap = await readFile(new URL('../src/database/migrations/039_safe_super_admin_bootstrap.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(migration, /uq_roles_single_super_admin/);
  assert.doesNotMatch(migration, /UPDATE\s+roles[\s\S]*is_super_admin/i);
  assert.match(migration, /\('users\.activate'\)/);
  assert.match(migration, /\('events\.manage_all'\)/);
  assert.match(migration, /\('services\.manage_own'\)/);
  assert.match(migration, /\('complaints\.manage'\)/);
  assert.match(migration, /ON CONFLICT \(permission_key\) DO NOTHING/i);
  assert.match(migration, /CROSS JOIN \(VALUES[\s\S]*'view'[\s\S]*'create'[\s\S]*'edit'[\s\S]*'delete'[\s\S]*'approve'[\s\S]*'export'[\s\S]*'manage'/i);
  assert.match(safeBootstrap, /SET is_super_admin = FALSE[\s\S]*LOWER\(name\) IN \('admin', 'administrator'\)/i);
  assert.match(safeBootstrap, /already has members; manual review is required/);
  assert.match(safeBootstrap, /VALUES \('Super Administrator'[\s\S]*TRUE, TRUE\)/);
  assert.doesNotMatch(safeBootstrap, /INSERT INTO user_roles/i);
  assert.match(migrationScript, /'038_dynamic_admin_rbac\.sql'/);
  assert.match(migrationScript, /'039_safe_super_admin_bootstrap\.sql'/);
  assert.match(databaseChecker, /'038_dynamic_admin_rbac\.sql'/);
  assert.match(databaseChecker, /'039_safe_super_admin_bootstrap\.sql'/);
  assert.match(databaseChecker, /has_super_admin_index/);
  assert.match(databaseChecker, /unsafe_admin_roles/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(safeBootstrap, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\s+users\b/i);
});

test('admin permission migration removes only legacy wildcard grants and keeps granular assignment explicit', async () => {
  const migration = await readFile(new URL('../src/database/migrations/041_remove_legacy_admin_wildcard_grants.sql', import.meta.url), 'utf8');
  const permissionSeed = await readFile(new URL('../src/database/migrations/038_dynamic_admin_rbac.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const adminRoute = await readFile(new URL('../src/routes/postgresAdmin.js', import.meta.url), 'utf8');

  assert.match(permissionSeed, /'dashboard',\s*'Dashboard'/);
  assert.match(permissionSeed, /\('view',\s*'View'\)/);
  assert.match(migration, /DELETE FROM role_permissions rp[\s\S]*USING permissions p, roles r/i);
  assert.match(migration, /p\.permission_key IN \('admin:\*', 'admin\.\*', '\*'\)/);
  assert.match(migration, /r\.is_super_admin = FALSE/);
  assert.doesNotMatch(migration, /INSERT INTO role_permissions|INSERT INTO permissions|UPDATE roles/i);
  assert.match(adminRoute, /currentKeys = permissionResult\.rows[\s\S]*filter\(\(key\) => role\.is_super_admin \|\| !\['admin:\*', 'admin\.\*', '\*'\]\.includes\(key\)\)/);
  assert.match(migrationScript, /'041_remove_legacy_admin_wildcard_grants\.sql'/);
  assert.match(databaseChecker, /'041_remove_legacy_admin_wildcard_grants\.sql'/);
  assert.match(databaseChecker, /non_super_admin_wildcard_grants/);
});

test('support contact defaults migrate only missing or blank settings', async () => {
  const migration = await readFile(new URL('../src/database/migrations/048_eventhub_support_contact_defaults.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /'support_phone', '\+251986481821'/);
  assert.match(migration, /'support_email', 'bekelea906@gmail\.com'/);
  assert.match(migration, /ON CONFLICT \(setting_key\) DO UPDATE/i);
  assert.match(migration, /WHERE BTRIM\(system_settings\.setting_value\) = ''/i);
  assert.doesNotMatch(migration, /\bDELETE\b|\bDROP\b|\bTRUNCATE\b/i);
  assert.match(migrationScript, /'048_eventhub_support_contact_defaults\.sql'/);
  assert.match(databaseChecker, /'048_eventhub_support_contact_defaults\.sql'/);
});

test('provider post permission is assigned idempotently and verified by isolated Neon checks', async () => {
  const migration = await readFile(new URL('../src/database/migrations/050_provider_post_permissions.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /VALUES \('posts\.manage_own'/);
  assert.match(migration, /LOWER\(TRIM\(provider\.name\)\) = 'provider'/);
  assert.match(migration, /provider\.is_active = TRUE/);
  assert.match(migration, /ON CONFLICT \(role_id, permission_id\) DO NOTHING/);
  assert.doesNotMatch(migration, /\bDELETE\b|\bDROP\b|\bTRUNCATE\b/i);
  assert.match(migrationScript, /'050_provider_post_permissions\.sql'/);
  assert.match(databaseChecker, /'050_provider_post_permissions\.sql'/);
  assert.match(databaseChecker, /roleIntegrity\.provider_permissions !== 34/);
});

test('user index migration targets normalized user-role relationships instead of a nonexistent users.role column', async () => {
  const migration = await readFile(new URL('../src/database/migrations/022_add_user_indexes.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_user_roles_role_user\s+ON user_roles \(role_id, user_id\)/i);
  assert.doesNotMatch(migration, /users\s*\(\s*role\s*\)|idx_users_email_lower|idx_users_created_at/i);
  assert.match(migrationScript, /'022_add_user_indexes\.sql'/);
});

test('guest RSVP migration is additive, retains token privacy, and is enabled for isolated Neon testing', async () => {
  const sql = await readFile(new URL('../src/database/migrations/023_event_guest_rsvps.sql', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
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
  const sql = await readFile(new URL('../src/database/migrations/024_payment_checkout_reconciliation.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(sql, /ADD COLUMN IF NOT EXISTS checkout_url TEXT/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS provider_transaction_id VARCHAR\(190\)/i);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_payments_booking_status/i);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migrationScript, /'024_payment_checkout_reconciliation\.sql'/);
});

test('payment confirmation migration preserves booking records and permits application statuses', async () => {
  const sql = await readFile(new URL('../src/database/migrations/025_booking_payment_confirmation_status.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(sql, /DROP CONSTRAINT IF EXISTS bookings_status_check/i);
  assert.match(sql, /'confirmed'/);
  assert.match(sql, /'in_progress'/);
  assert.doesNotMatch(sql, /DROP\s+TABLE|TRUNCATE|DELETE\s+FROM/i);
  assert.match(migrationScript, /'025_booking_payment_confirmation_status\.sql'/);
});

test('homepage content migration is included and verified for isolated Neon testing', async () => {
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migrationScript, /'026_homepage_content\.sql'/);
  assert.match(migrationScript, /!publicTableNames\.includes\('homepage_content'\)/);
});

test('featured homepage content migration backfills published records and is enabled for isolated Neon testing', async () => {
  const migration = await readFile(new URL('../src/database/migrations/027_homepage_content_featured.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN is_featured BOOLEAN NOT NULL DEFAULT FALSE/i);
  assert.match(migration, /WHERE status = 'published'[\s\S]*published_at <= NOW\(\)[\s\S]*image_data IS NOT NULL/i);
  assert.match(migration, /CREATE INDEX idx_homepage_content_featured/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'027_homepage_content_featured\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('027_homepage_content_featured\.sql'\)/);
});

test('posts migration seeds public updates and is included in isolated Neon verification', async () => {
  const migration = await readFile(new URL('../src/database/migrations/028_posts.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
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

test('posts archive and view-count migration is allowed and verified on isolated Neon only', async () => {
  const migration = await readFile(new URL('../src/database/migrations/040_posts_archive_view_count.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN view_count BIGINT NOT NULL DEFAULT 0/i);
  assert.match(migration, /CHECK \(view_count >= 0\)/i);
  assert.match(migration, /status IN \('draft', 'published', 'archived'\)/i);
  assert.match(migration, /CREATE INDEX idx_posts_recommended/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'040_posts_archive_view_count\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('040_posts_archive_view_count\.sql'\)/);
  assert.match(migrationScript, /posts_view_count_nonnegative/);
  assert.match(migrationScript, /idx_posts_recommended/);
  assert.match(databaseChecker, /'040_posts_archive_view_count\.sql'/);
  assert.match(databaseChecker, /posts_view_count_nonnegative/);
  assert.match(databaseChecker, /idx_posts_recommended/);
});

test('provider post marketplace migration is allowlisted and verified on isolated Neon only', async () => {
  const migration = await readFile(
    new URL('../src/database/migrations/091_provider_posts_marketplace.sql', import.meta.url),
    'utf8',
  );
  const migrationScript = await readFile(
    new URL('../../scripts/database/migrate-neon-test.js', import.meta.url),
    'utf8',
  );
  const databaseChecker = await readFile(
    new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url),
    'utf8',
  );

  assert.match(migration, /ADD COLUMN post_type VARCHAR\(16\)/);
  assert.match(migration, /ADD COLUMN approval_status VARCHAR\(16\)/);
  assert.match(migration, /CREATE UNIQUE INDEX idx_posts_author_idempotency_key/);
  assert.match(migrationScript, /'091_provider_posts_marketplace\.sql'/);
  assert.match(migrationScript, /has_idempotency_index/);
  assert.match(databaseChecker, /'091_provider_posts_marketplace\.sql'/);
  assert.match(databaseChecker, /has_public_visibility_index/);
  assert.doesNotMatch(migration, /\bDROP\s+(?:TABLE|SCHEMA)\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('customer dashboard task migration is additive and included in isolated Neon verification', async () => {
  const migration = await readFile(new URL('../src/database/migrations/052_customer_dashboard_tasks.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS customer_dashboard_tasks/i);
  assert.match(migration, /user_id BIGINT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /CHECK \(status IN \('open', 'completed'\)\)/i);
  assert.match(migration, /idx_customer_dashboard_tasks_user_status_created/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'052_customer_dashboard_tasks\.sql'/);
  assert.match(schema, /'customer_dashboard_tasks'/);
  assert.match(databaseChecker, /customer_dashboard_tasks/);
});

test('administrator dashboard task migration is included in isolated Neon setup and schema checks', async () => {
  const migration = await readFile(new URL('../src/database/migrations/054_dashboard_tasks.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS dashboard_tasks/i);
  assert.match(migration, /user_id BIGINT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /idx_dashboard_tasks_user_status_created/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'054_dashboard_tasks\.sql'/);
  assert.match(schema, /'dashboard_tasks'/);
  assert.match(databaseChecker, /'054_dashboard_tasks\.sql'/);
  assert.match(databaseChecker, /dashboard_tasks/);
});

test('customer discovery and events migrations are allowed and verified on isolated Neon', async () => {
  const discoverMigration = await readFile(new URL('../src/database/migrations/078_customer_discover.sql', import.meta.url), 'utf8');
  const eventsMigration = await readFile(new URL('../src/database/migrations/079_customer_events_management.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(discoverMigration, /CREATE TABLE IF NOT EXISTS customer_discover_favorites/i);
  assert.match(eventsMigration, /ADD COLUMN IF NOT EXISTS services_needed JSONB/i);
  assert.match(eventsMigration, /ON CONFLICT \(permission_key\) DO NOTHING/i);
  assert.match(migrationScript, /'078_customer_discover\.sql'/);
  assert.match(migrationScript, /'079_customer_events_management\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('078_customer_discover\.sql'\)/);
  assert.match(migrationScript, /!recordedNames\.includes\('079_customer_events_management\.sql'\)/);
  assert.match(migrationScript, /!publicTableNames\.includes\('customer_discover_favorites'\)/);
  assert.doesNotMatch(
    `${discoverMigration}\n${eventsMigration}`,
    /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i,
  );
});

test('customer support tickets migration and permission policy are included in isolated Neon checks', async () => {
  const migration = await readFile(new URL('../src/database/migrations/081_customer_support_tickets.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const rbac = await readFile(new URL('../src/lib/rbac.js', import.meta.url), 'utf8');
  const adminRoute = await readFile(new URL('../src/routes/postgresAdminReviewsComplaints.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS complaint_messages/i);
  assert.match(migration, /complaint_id BIGINT NOT NULL REFERENCES complaints\(id\)/i);
  assert.match(migration, /sender_role IN \('customer', 'admin'\)/i);
  assert.match(migration, /'support\.tickets\.view_own'/);
  assert.match(migration, /'support\.tickets\.create_own'/);
  assert.match(migration, /'support\.tickets\.reply_own'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'081_customer_support_tickets\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('081_customer_support_tickets\.sql'\)/);
  assert.match(migrationScript, /!publicTableNames\.includes\('complaint_messages'\)/);
  assert.match(schema, /'complaint_messages'/);
  assert.match(rbac, /'support\.tickets\.view_own', 'support\.tickets\.create_own', 'support\.tickets\.reply_own'/);
  assert.match(adminRoute, /router\.post\('\/complaints\/:id\/reply'/);
  assert.match(adminRoute, /INSERT INTO complaint_messages/);
});

test('provider support migration grants own-ticket permissions and allows provider ticket messages', async () => {
  const migration = await readFile(new URL('../src/database/migrations/086_provider_support_tickets.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');
  const rbac = await readFile(new URL('../src/lib/rbac.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.match(migration, /category IN \('bookings', 'services', 'payments', 'account', 'events', 'other'\)/i);
  assert.match(migration, /sender_role IN \('customer', 'provider', 'admin'\)/i);
  assert.match(migration, /LOWER\(TRIM\(provider\.name\)\) = 'provider'\s+AND provider\.is_active = TRUE/i);
  assert.match(migration, /'support\.tickets\.view_own'/);
  assert.match(migration, /'support\.tickets\.create_own'/);
  assert.match(migration, /'support\.tickets\.reply_own'/);
  assert.match(migrationScript, /'086_provider_support_tickets\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('086_provider_support_tickets\.sql'\)/);
  assert.match(migrationScript, /providerRoleIntegrity\.rows\[0\]\?\.provider_permissions !== 34/);
  assert.match(databaseChecker, /migration_name === '086_provider_support_tickets\.sql'/);
  assert.match(rbac, /'support\.tickets\.view_own', 'support\.tickets\.create_own', 'support\.tickets\.reply_own'/);
  assert.match(app, /app\.use\('\/api\/provider\/support'/);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
});

test('customer settings migration is additive and included in PostgreSQL readiness and isolated Neon verification', async () => {
  const migration = await readFile(new URL('../src/database/migrations/082_customer_settings.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../src/lib/postgresSchema.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS city/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS bio/i);
  assert.match(migration, /CREATE TABLE IF NOT EXISTS customer_settings/i);
  assert.match(migration, /REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /notification_preferences JSONB/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'082_customer_settings\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('082_customer_settings\.sql'\)/);
  assert.match(migrationScript, /!publicTableNames\.includes\('customer_settings'\)/);
  assert.match(schema, /'customer_settings'/);
  assert.match(app, /customer_settings:\s*\[/);
});

test('provider event pricing migration is additive and included in isolated Neon and readiness checks', async () => {
  const migration = await readFile(new URL('../src/database/migrations/084_provider_event_management.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');

  assert.match(migration, /ADD COLUMN IF NOT EXISTS ticket_price NUMERIC\(12, 2\)/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS currency CHAR\(3\) NOT NULL DEFAULT 'ETB'/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'084_provider_event_management\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('084_provider_event_management\.sql'\)/);
  assert.match(app, /events:\s*\['ticket_price', 'currency', 'archived_at'\]/);
});

test('provider customer notes migration is scoped to the owning vendor and allowlisted for Neon tests', async () => {
  const migration = await readFile(new URL('../src/database/migrations/085_provider_customer_management.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');

  assert.match(migration, /CREATE TABLE IF NOT EXISTS vendor_customer_notes/i);
  assert.match(migration, /vendor_id BIGINT NOT NULL REFERENCES vendor_profiles\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /customer_id BIGINT NOT NULL REFERENCES users\(id\) ON DELETE CASCADE/i);
  assert.match(migration, /CREATE INDEX IF NOT EXISTS idx_vendor_customer_notes_scope/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'085_provider_customer_management\.sql'/);
  assert.match(migrationScript, /!recordedNames\.includes\('085_provider_customer_management\.sql'\)/);
  assert.match(migrationScript, /!publicTableNames\.includes\('vendor_customer_notes'\)/);
});

test('passwordless invitation migration allows null hashes and is included in isolated Neon verification', async () => {
  const migration = await readFile(new URL('../src/database/migrations/053_allow_passwordless_invited_users.sql', import.meta.url), 'utf8');
  const migrationScript = await readFile(new URL('../../scripts/database/migrate-neon-test.js', import.meta.url), 'utf8');
  const databaseChecker = await readFile(new URL('../../scripts/maintenance/check-neon-test-db.js', import.meta.url), 'utf8');

  assert.match(migration, /ALTER TABLE users\s+ALTER COLUMN password_hash DROP NOT NULL/i);
  assert.doesNotMatch(migration, /\bDROP\s+TABLE\b|\bTRUNCATE\b|\bDELETE\s+FROM\b/i);
  assert.match(migrationScript, /'053_allow_passwordless_invited_users\.sql'/);
  assert.match(databaseChecker, /'053_allow_passwordless_invited_users\.sql'/);
  assert.match(databaseChecker, /identityNullability\.get\('password_hash'\) !== 'YES'/);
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

test('default migration discovery uses the relocated migration directory and excludes rollback SQL', async () => {
  const discoveredMigrations = [];
  const database = {
    migrationPool: {},
    async inTransaction(work) {
      return work({
        async query(sql, values) {
          if (sql.startsWith('SELECT migration_name')) {
            discoveredMigrations.push(values[0]);
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 1, rows: [] };
        },
      });
    },
  };

  const appliedMigrations = await runPostgresMigrations(database);
  assert.deepEqual(appliedMigrations, discoveredMigrations);
  assert.ok(appliedMigrations.includes('001_initial_schema.sql'));
  assert.ok(appliedMigrations.includes('054_dashboard_tasks.sql'));
  assert.ok(appliedMigrations.includes('011_service_navigation_categories.sql'));
  assert.equal(appliedMigrations.includes('011_restore_service_category_navigation.sql'), false);
  assert.deepEqual(appliedMigrations, [...appliedMigrations].sort());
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
