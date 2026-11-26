import { loadNeonTestEnvironment } from '../src/lib/neonTestEnvironment.js';
import { runPostgresMigrations } from '../src/lib/postgresMigrate.js';
import { postgresApplicationTables } from '../src/lib/postgresSchema.js';
import { createPostgresDatabase, formatPostgresError, getPostgresFailureCode } from '../src/postgresDb.js';

const requiredArguments = new Set([
  '--target=isolated-neon-eventhub',
  '--authorize-allowlisted-migrations',
]);
const suppliedArguments = process.argv.slice(2);
if (suppliedArguments.length !== requiredArguments.size
  || new Set(suppliedArguments).size !== requiredArguments.size
  || suppliedArguments.some((argument) => !requiredArguments.has(argument))) {
  console.error(
    'Refusing Neon test migrations. Pass exactly --target=isolated-neon-eventhub '
      + 'and --authorize-allowlisted-migrations to apply only the script allowlist.',
  );
  process.exit(2);
}

function postgresMajorVersion(version) {
  return Number(version.match(/\b(\d+)\./)?.[1]);
}

let database;
try {
  const environment = await loadNeonTestEnvironment();
  database = createPostgresDatabase(environment);
  const runtimeIdentity = await database.verifyRuntimeConnection();
  if (postgresMajorVersion(runtimeIdentity.server_version) !== 18) {
    throw new Error('The isolated Neon test database must use PostgreSQL 18.');
  }
  if (runtimeIdentity.database_name !== 'eventhub') {
    throw new Error('The pooled Neon test connection must target the isolated eventhub database.');
  }
  console.log('Neon pooled PostgreSQL 18 connection, current_database(), and SELECT 1: PASS.');

  const before = await database.runtimeAdapter.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const migrationDatabase = {
    migrationPool: database.runtimePool,
    inTransaction(work, pool) {
      if (pool !== database.runtimePool) {
        throw new Error('Neon test migrations must use the verified pooled test connection.');
      }
      return database.runtimeAdapter.inTransaction(work);
    },
  };
  const applied = await runPostgresMigrations(migrationDatabase, {
    allowedMigrations: [
      '001_initial_schema.sql',
      '002_full_feature_schema.sql',
      '003_legacy_constraint_parity.sql',
      '004_reporting_indexes.sql',
      '005_module_lock_timestamp.sql',
      '006_customer_role_seed.sql',
      '007_case_insensitive_user_email.sql',
      '008_vendor_dashboard_permissions.sql',
      '009_payment_status_width.sql',
      '010_customer_dashboard_permissions.sql',
      '018_user_digital_and_fid_ids.sql',
      '019_usernames_and_terms_acceptance.sql',
      '023_event_guest_rsvps.sql',
      '024_payment_checkout_reconciliation.sql',
      '025_booking_payment_confirmation_status.sql',
      '026_homepage_content.sql',
      '027_homepage_content_featured.sql',
      '028_posts.sql',
      '031_optional_registration_details.sql',
      '032_unique_user_phone.sql',
      '033_account_email_verification.sql',
      '034_r2_file_metadata.sql',
      '035_notification_socket_delivery.sql',
      '037_eventhub_office_location.sql',
      '038_dynamic_admin_rbac.sql',
    ],
  });
  if (applied.length) {
    console.log(`Applied ${applied.length} PostgreSQL test migration(s): ${applied.join(', ')}`);
  } else {
    console.log('PostgreSQL test database is up to date.');
  }

  const migrationRecords = await database.runtimeAdapter.query(
    'SELECT migration_name FROM schema_migrations ORDER BY migration_name',
  );
  const tables = await database.runtimeAdapter.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const foreignKeys = await database.runtimeAdapter.query(
    `SELECT COUNT(*)::integer AS count FROM pg_constraint
     WHERE connamespace = 'public'::regnamespace AND contype = 'f'`,
  );
  const indexes = await database.runtimeAdapter.query(
    `SELECT COUNT(*)::integer AS count FROM pg_indexes WHERE schemaname = 'public'`,
  );
  const homepageFeaturedColumn = await database.runtimeAdapter.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'homepage_content'
         AND column_name = 'is_featured'
     ) AS exists`,
  );
  const phoneIndex = await database.runtimeAdapter.query(
    `SELECT EXISTS (
       SELECT 1 FROM pg_indexes
       WHERE schemaname = 'public' AND indexname = 'uq_users_phone'
     ) AS exists`,
  );
  const verificationColumn = await database.runtimeAdapter.query(
    `SELECT is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name = 'email_verified'`,
  );
  const mediaColumns = await database.runtimeAdapter.query(
    `SELECT table_name, column_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND (table_name, column_name) IN (
         ('users', 'profile_photo_object_key'),
         ('users', 'profile_photo_sha256'),
         ('vendor_media', 'object_key'),
         ('vendor_media', 'sha256'),
         ('vendor_verification_documents', 'object_key'),
         ('vendor_verification_documents', 'sha256'),
         ('vendor_media', 'content'),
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
  const recordedNames = migrationRecords.rows.map((row) => row.migration_name);
  const publicTableNames = tables.rows.map((row) => row.tablename);
  if (!recordedNames.includes('001_initial_schema.sql')
    || !recordedNames.includes('002_full_feature_schema.sql')
    || !recordedNames.includes('003_legacy_constraint_parity.sql')
    || !recordedNames.includes('004_reporting_indexes.sql')
    || !recordedNames.includes('005_module_lock_timestamp.sql')
    || !recordedNames.includes('006_customer_role_seed.sql')
    || !recordedNames.includes('007_case_insensitive_user_email.sql')
    || !recordedNames.includes('008_vendor_dashboard_permissions.sql')
    || !recordedNames.includes('009_payment_status_width.sql')
    || !recordedNames.includes('010_customer_dashboard_permissions.sql')
    || !recordedNames.includes('018_user_digital_and_fid_ids.sql')
    || !recordedNames.includes('019_usernames_and_terms_acceptance.sql')
    || !recordedNames.includes('023_event_guest_rsvps.sql')
    || !recordedNames.includes('024_payment_checkout_reconciliation.sql')
    || !recordedNames.includes('025_booking_payment_confirmation_status.sql')
    || !recordedNames.includes('026_homepage_content.sql')
    || !recordedNames.includes('027_homepage_content_featured.sql')
    || !recordedNames.includes('028_posts.sql')
    || !recordedNames.includes('031_optional_registration_details.sql')
    || !recordedNames.includes('032_unique_user_phone.sql')
    || !recordedNames.includes('033_account_email_verification.sql')
    || !recordedNames.includes('034_r2_file_metadata.sql')
    || !recordedNames.includes('035_notification_socket_delivery.sql')
    || !recordedNames.includes('037_eventhub_office_location.sql')
    || !recordedNames.includes('038_dynamic_admin_rbac.sql')
    || postgresApplicationTables.some((tableName) => !publicTableNames.includes(tableName))
    || !publicTableNames.includes('homepage_content')
    || !publicTableNames.includes('posts')
    || !publicTableNames.includes('account_verification_otps')
    || !publicTableNames.includes('event_media')
    || !homepageFeaturedColumn.rows[0]?.exists
    || !phoneIndex.rows[0]?.exists
    || verificationColumn.rows[0]?.is_nullable !== 'NO'
    || !String(verificationColumn.rows[0]?.column_default || '').includes('false')
    || mediaColumns.rows.length !== 8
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
    || rbacIntegrity.rows[0]?.seeded_admin_permissions !== 14
    || !publicTableNames.includes('schema_migrations')) {
    throw new Error('PostgreSQL schema integrity check failed: expected migration record or core tables are missing.');
  }
  if (foreignKeys.rows[0]?.count < 1) {
    throw new Error('PostgreSQL schema integrity check failed: no public foreign keys were found.');
  }
  if (indexes.rows[0]?.count < postgresApplicationTables.length) {
    throw new Error('PostgreSQL schema integrity check failed: expected table indexes are missing.');
  }
  console.log(`Previously present public tables: ${before.rows.map((row) => row.tablename).join(', ') || '(none)'}`);
  console.log(`Applied migration records: ${recordedNames.join(', ') || '(none)'}`);
  console.log(`Public tables: ${publicTableNames.join(', ')}`);
  console.log(`Public foreign-key constraints: ${foreignKeys.rows[0].count} (PASS).`);
  console.log(`Public indexes (including primary/unique indexes): ${indexes.rows[0].count} (PASS).`);
} catch (error) {
  console.error(`Neon test migration failed [${getPostgresFailureCode(error)}]: ${formatPostgresError(error)}`);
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
