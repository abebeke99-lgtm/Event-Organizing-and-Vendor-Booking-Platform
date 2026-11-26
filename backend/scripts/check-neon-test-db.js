import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { createPostgresDatabase, formatPostgresError, getPostgresFailureCode } from '../src/postgresDb.js';
import { postgresApplicationTables } from '../src/lib/postgresSchema.js';

function postgresMajorVersion(version) {
  return Number(version.match(/\b(\d+)\./)?.[1]);
}

let database;
try {
  const environment = await loadNeonTestEnvironment();
  database = createPostgresDatabase(environment);
  const runtime = await database.verifyRuntimeConnection();
  const migration = await database.verifyMigrationConnection();
  if (postgresMajorVersion(runtime.server_version) !== 18 || postgresMajorVersion(migration.server_version) !== 18) {
    throw new Error('The isolated Neon test database must use PostgreSQL 18.');
  }
  if (runtime.database_name !== 'eventhub' || migration.database_name !== 'eventhub') {
    throw new Error('Both Neon test connections must target the isolated eventhub database.');
  }
  console.log('Neon test pooled connection: PASS (PostgreSQL 18).');
  console.log('Neon test direct connection: PASS (PostgreSQL 18).');
  const schema = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*) FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE')::integer AS table_count,
       (SELECT COUNT(*) FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace AND contype = 'f')::integer AS foreign_key_count,
       (SELECT COUNT(*) FROM pg_indexes WHERE schemaname = 'public')::integer AS index_count`,
  );
  const tables = await database.runtimeAdapter.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  const appliedMigrations = await database.runtimeAdapter.query(
    'SELECT migration_name FROM schema_migrations ORDER BY migration_name',
  );
  const identityColumns = await database.runtimeAdapter.query(
    `SELECT column_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name IN ('digital_id', 'fid_number', 'username', 'terms_accepted_at', 'full_name', 'email')`,
  );
  const verificationColumns = await database.runtimeAdapter.query(
    `SELECT column_name, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name IN ('email_verified', 'profile_photo_object_key', 'profile_photo_sha256')`,
  );
  const mediaColumns = await database.runtimeAdapter.query(
    `SELECT table_name, column_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (table_name, column_name) IN (
         ('vendor_media', 'object_key'),
         ('vendor_media', 'sha256'),
         ('vendor_media', 'content'),
         ('vendor_verification_documents', 'object_key'),
         ('vendor_verification_documents', 'sha256'),
         ('vendor_verification_documents', 'content')
       )`,
  );
  const featureIndexes = await database.runtimeAdapter.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname IN (
         'idx_account_verification_otps_user_created',
         'idx_account_verification_otps_expiry',
         'idx_vendor_media_object_key',
         'idx_vendor_documents_object_key',
         'idx_event_media_event_created'
       )`,
  );
  const notificationDelivery = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1
         FROM pg_trigger trigger_row
         JOIN pg_class table_row ON table_row.oid = trigger_row.tgrelid
         JOIN pg_namespace namespace_row ON namespace_row.oid = table_row.relnamespace
         WHERE namespace_row.nspname = 'public'
           AND table_row.relname = 'notifications'
           AND trigger_row.tgname = 'notifications_socket_delivery'
           AND NOT trigger_row.tgisinternal
       ) AS has_trigger,
       EXISTS (
         SELECT 1 FROM pg_proc function_row
         JOIN pg_namespace namespace_row ON namespace_row.oid = function_row.pronamespace
         WHERE namespace_row.nspname = 'public'
           AND function_row.proname = 'notify_eventhub_notification_insert'
       ) AS has_function`,
  );
  const rbacIntegrity = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'roles'
           AND column_name = 'is_super_admin'
       ) AS has_super_admin_column,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'uq_roles_single_super_admin'
       ) AS has_super_admin_index,
       (SELECT COUNT(*)::integer FROM roles WHERE is_super_admin = TRUE) AS super_admin_roles,
       (SELECT COUNT(*)::integer FROM permissions
        WHERE permission_key IN (
          'dashboard.view', 'users.create', 'events.approve', 'bookings.export',
          'vendors.manage', 'payments.approve', 'posts.view', 'reports.export',
          'notifications.manage', 'settings.manage', 'audit_logs.view',
          'contact.view', 'roles.manage', 'profile.edit'
        )) AS seeded_admin_permissions`,
  );
  const identityIntegrity = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*)::integer FROM users
        WHERE digital_id IS NULL OR BTRIM(digital_id) = '') AS missing_digital_ids,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'users'
           AND indexname = 'uq_users_digital_id'
           AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
       ) AS has_unique_digital_id,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'users'
           AND indexname = 'uq_users_username_lower'
           AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
       ) AS has_unique_username,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'users'
           AND indexname = 'uq_users_phone'
           AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
       ) AS has_unique_phone`,
  );
  const actualTables = new Set(tables.rows.map((row) => row.tablename));
  const missingTables = postgresApplicationTables.filter((tableName) => !actualTables.has(tableName));
  console.log(
    `Neon test schema: ${postgresApplicationTables.length - missingTables.length} of `
      + `${postgresApplicationTables.length} application tables present; `
      + `${schema.rows[0].table_count} public tables, ${schema.rows[0].foreign_key_count} foreign keys, `
      + `${schema.rows[0].index_count} indexes.`,
  );
  if (missingTables.length) {
    const error = new Error(
      `The isolated Neon test database is missing application tables: ${missingTables.join(', ')}.`,
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const identityNullability = new Map(
    identityColumns.rows.map((column) => [column.column_name, column.is_nullable]),
  );
  const phoneMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '032_unique_user_phone.sql',
  );
  if (!phoneMigrationApplied || !identityIntegrity.rows[0].has_unique_phone) {
    const error = new Error(
      'Migration 032 (unique user phone) is not applied on isolated Neon: its guard found existing '
        + 'duplicate normalized phone values. Resolve those test records under an approved data policy '
        + 'before applying the unique index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  if (identityNullability.get('digital_id') !== 'NO'
    || identityNullability.get('fid_number') !== 'YES'
    || identityNullability.get('username') !== 'YES'
    || identityNullability.get('terms_accepted_at') !== 'YES'
    || identityNullability.get('full_name') !== 'YES'
    || identityNullability.get('email') !== 'YES'
    || identityIntegrity.rows[0].missing_digital_ids !== 0
    || !identityIntegrity.rows[0].has_unique_digital_id
    || !identityIntegrity.rows[0].has_unique_username
    || !appliedMigrations.rows.some((row) => row.migration_name === '018_user_digital_and_fid_ids.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '019_usernames_and_terms_acceptance.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '031_optional_registration_details.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '033_account_email_verification.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '034_r2_file_metadata.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '035_notification_socket_delivery.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '037_eventhub_office_location.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '038_dynamic_admin_rbac.sql')
    || !actualTables.has('account_verification_otps')
    || !actualTables.has('event_media')
    || !verificationColumns.rows.some((column) => (
      column.column_name === 'email_verified'
      && column.is_nullable === 'NO'
      && String(column.column_default || '').includes('false')
    ))
    || verificationColumns.rows.filter((column) => (
      ['profile_photo_object_key', 'profile_photo_sha256'].includes(column.column_name)
    )).length !== 2
    || mediaColumns.rows.length !== 6
    || mediaColumns.rows.some((column) => (
      ['vendor_media', 'vendor_verification_documents'].includes(column.table_name)
      && column.column_name === 'content'
      && column.is_nullable !== 'YES'
    ))
    || featureIndexes.rows.length !== 5
    || !notificationDelivery.rows[0]?.has_trigger
    || !notificationDelivery.rows[0]?.has_function
    || !rbacIntegrity.rows[0]?.has_super_admin_column
    || !rbacIntegrity.rows[0]?.has_super_admin_index
    || rbacIntegrity.rows[0]?.super_admin_roles !== 1
    || rbacIntegrity.rows[0]?.seeded_admin_permissions !== 14) {
    const error = new Error(
      'The isolated Neon user identity or authentication schema is missing required columns, values, or uniqueness.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  console.log('Neon test user/auth schema: digital IDs, usernames, and phones are unique; optional identity fields are nullable (PASS).');
  console.log('Neon test RBAC schema: one protected Super Administrator role and seeded admin permissions (PASS).');
  console.log(`Applied Neon test migrations: ${appliedMigrations.rows.map((row) => row.migration_name).join(', ')}.`);
} catch (error) {
  const isIncompleteSchema = error.code === 'DB_SCHEMA_INCOMPLETE';
  const failureCode = isIncompleteSchema ? error.code : getPostgresFailureCode(error);
  const message = isIncompleteSchema ? error.message : formatPostgresError(error);
  console.error(`Neon test database check failed [${failureCode}]: ${message}`);
  process.exitCode = 1;
} finally {
  if (database) {
    try {
      await database.close();
    } catch (error) {
      console.error(`Failed to close PostgreSQL test connections: ${formatPostgresError(error)}`);
      process.exitCode = 1;
    }
  }
}
