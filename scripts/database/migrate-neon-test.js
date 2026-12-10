import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';
import { runPostgresMigrations } from '../../backend/src/lib/postgresMigrate.js';
import { postgresApplicationTables } from '../../backend/src/lib/postgresSchema.js';
import { createPostgresDatabase, formatPostgresError, getPostgresFailureCode } from '../../backend/src/postgresDb.js';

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
  const businessCountsBefore = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*)::bigint FROM users) AS users,
       (SELECT COUNT(*)::bigint FROM vendor_profiles) AS vendor_profiles,
       (SELECT COUNT(*)::bigint FROM events) AS events,
       (SELECT COUNT(*)::bigint FROM bookings) AS bookings,
       (SELECT COUNT(*)::bigint FROM payments) AS payments`,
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
      '014_social_auth.sql',
      '015_microsoft_admin_oauth.sql',
      '016_public_oauth_registration_roles.sql',
      '018_user_digital_and_fid_ids.sql',
      '019_usernames_and_terms_acceptance.sql',
      '022_add_user_indexes.sql',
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
      '039_safe_super_admin_bootstrap.sql',
      '040_posts_archive_view_count.sql',
      '041_remove_legacy_admin_wildcard_grants.sql',
      '042_assign_admin_dashboard_view.sql',
      '043_merge_organizer_vendor_to_provider.sql',
      '044_main_role_mapping.sql',
      '045_assign_admin_permissions.sql',
      '046_provider_oauth_role.sql',
      '047_provider_dashboard_permissions.sql',
      '048_eventhub_support_contact_defaults.sql',
      '049_public_registration_review.sql',
      '050_provider_post_permissions.sql',
      '052_customer_dashboard_tasks.sql',
      '053_allow_passwordless_invited_users.sql',
      '054_dashboard_tasks.sql',
      '055_account_verification_link_tokens.sql',
      '056_account_email_change_otp_challenges.sql',
      '060_provider_verification_metadata.sql',
      '061_user_oauth_provider_columns.sql',
      '062_admin_service_management.sql',
      '063_admin_service_management_permissions.sql',
      '064_admin_content_categories.sql',
      '065_admin_loyalty_programs.sql',
      '066_admin_notification_campaigns.sql',
      '067_admin_loyalty_points.sql',
      '068_system_settings_runtime_controls.sql',
      '069_system_management_general.sql',
      '070_audit_logs_readonly_indexes.sql',
      '071_general_settings_safe_defaults.sql',
      '072_security_policy_enforcement.sql',
      '073_integrations_status_tests.sql',
      '074_maintenance_controls.sql',
      '075_admin_notification_settings.sql',
      '076_backup_operations.sql',
      '077_restore_provider_quote_permission.sql',
      '078_customer_discover.sql',
      '079_customer_events_management.sql',
      '080_customer_engagement_review_photos.sql',
      '081_customer_support_tickets.sql',
      '082_customer_settings.sql',
      '083_provider_dashboard_indexes.sql',
      '084_provider_booking_management_indexes.sql',
      '084_provider_event_management.sql',
      '085_provider_customer_management.sql',
      '086_provider_support_tickets.sql',
      '087_provider_event_attendance.sql',
      '088_product_marketplace.sql',
      '089_provider_event_archival.sql',
      '090_customer_profile_address.sql',
      '090_customer_owned_products.sql',
      '091_provider_posts_marketplace.sql',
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
  const verificationTokenColumn = await database.runtimeAdapter.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'account_verification_otps'
         AND column_name = 'verification_token_hash'
     ) AS exists`,
  );
  const customerProductSchema = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'products'
           AND column_name = 'customer_id'
       ) AS has_customer_owner,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'products'
           AND column_name = 'customer_create_key'
       ) AS has_customer_create_key,
       to_regclass('public.customer_product_images') IS NOT NULL AS has_private_images`,
  );
  const providerPostSchema = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'posts'
           AND column_name = 'post_type'
       ) AS has_post_type,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'posts'
           AND column_name = 'approval_status'
       ) AS has_approval_status,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'posts'
           AND column_name = 'visibility'
       ) AS has_visibility,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'idx_posts_author_idempotency_key'
       ) AS has_idempotency_index,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'idx_posts_public_approval_visibility'
       ) AS has_public_visibility_index`,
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
  const businessCountsAfter = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*)::bigint FROM users) AS users,
       (SELECT COUNT(*)::bigint FROM vendor_profiles) AS vendor_profiles,
       (SELECT COUNT(*)::bigint FROM events) AS events,
       (SELECT COUNT(*)::bigint FROM bookings) AS bookings,
       (SELECT COUNT(*)::bigint FROM payments) AS payments`,
  );
  const postsSchema = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'posts'
           AND column_name = 'view_count' AND data_type = 'bigint'
           AND is_nullable = 'NO' AND column_default LIKE '%0%'
       ) AS has_view_count,
       EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace
           AND conrelid = 'public.posts'::regclass
           AND conname = 'posts_view_count_nonnegative'
           AND pg_get_constraintdef(oid) ILIKE '%view_count >= 0%'
       ) AS has_nonnegative_view_count,
       EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace
           AND conrelid = 'public.posts'::regclass
           AND conname = 'posts_status_check'
           AND pg_get_constraintdef(oid) ILIKE '%archived%'
       ) AS supports_archived_posts,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'idx_posts_recommended'
       ) AS has_recommended_index`,
  );
  const postsMigrationApplied = migrationRecords.rows.some(
    (row) => row.migration_name === '040_posts_archive_view_count.sql',
  );
  const providerRoleIntegrity = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*)::integer FROM roles
        WHERE LOWER(TRIM(name)) = 'provider' AND is_active = TRUE AND main_role = 'provider') AS active_provider_roles,
       (SELECT COUNT(*)::integer FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(TRIM(r.name)) IN (
          'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
        )) AS remaining_legacy_assignments,
       (SELECT COUNT(*)::integer FROM provider_role_migration_history h
        LEFT JOIN user_roles ur
          ON ur.user_id = h.user_id AND ur.role_id = h.provider_role_id
        WHERE ur.user_id IS NULL) AS missing_provider_assignments,
       (SELECT COUNT(DISTINCT p.permission_key)::integer
        FROM role_permissions rp
        JOIN roles r ON r.id = rp.role_id
        JOIN permissions p ON p.id = rp.permission_id
        WHERE LOWER(TRIM(r.name)) = 'provider'
          AND p.permission_key IN (
            'dashboard.view', 'dashboard.analytics', 'dashboard.reports',
            'events.view', 'events.create', 'events.edit', 'events.publish',
            'events.unpublish', 'events.manage_own', 'events.view_own',
            'bookings.create', 'bookings.view_own', 'bookings.cancel_own',
            'bookings.manage_status', 'bookings.accept_own',
            'vendors.view', 'vendors.view_own', 'vendors.manage_own', 'vendors.edit',
            'services.view', 'services.create', 'services.edit', 'services.publish',
            'services.manage_own', 'quotes.manage_own', 'payments.view_own',
            'reviews.view_own', 'notifications.view_own', 'messages.view', 'messages.send',
            'posts.manage_own', 'support.tickets.view_own',
            'support.tickets.create_own', 'support.tickets.reply_own'
          )) AS provider_permissions,
       (SELECT COUNT(*)::integer
        FROM role_permissions rp
        JOIN roles r ON r.id = rp.role_id
        JOIN permissions p ON p.id = rp.permission_id
        WHERE LOWER(TRIM(r.name)) = 'provider'
          AND (p.permission_key IN ('admin:*', 'admin.*', '*')
            OR p.permission_key LIKE 'system.%'
            OR p.permission_key LIKE 'roles.%'
            OR p.permission_key LIKE 'users.%'
            OR p.permission_key IN ('payments.refund', 'bookings.export', 'reports.export'))) AS provider_admin_permissions,
       (SELECT COUNT(DISTINCT main_role)::integer FROM roles
        WHERE is_active = TRUE AND main_role IN ('admin', 'provider', 'customer')) AS active_main_roles`,
  );
  const postsSchemaValid = postsMigrationApplied
    && postsSchema.rows[0]?.has_view_count
    && postsSchema.rows[0]?.has_nonnegative_view_count
    && postsSchema.rows[0]?.supports_archived_posts
    && postsSchema.rows[0]?.has_recommended_index;
  console.log(`Neon test posts schema: migration 040 ${postsSchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!postsSchemaValid) {
    const error = new Error(
      'The isolated Neon posts schema is missing migration 040, its view-count constraint, archive status, or recommendation index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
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
          EXISTS (
            SELECT 1 FROM pg_indexes
            WHERE schemaname = 'public' AND indexname = 'idx_user_roles_role_user'
          ) AS has_user_role_reverse_index,
          (SELECT COUNT(*)::integer FROM roles WHERE is_super_admin = TRUE) AS super_admin_roles,
          (SELECT COUNT(*)::integer FROM roles
           WHERE is_admin = TRUE AND LOWER(name) IN ('admin', 'administrator')
             AND is_super_admin = TRUE) AS unsafe_admin_roles,
          (SELECT COUNT(*)::integer FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
           JOIN permissions p ON p.id = rp.permission_id
           WHERE r.is_super_admin = FALSE
             AND p.permission_key IN ('admin:*', 'admin.*', '*')) AS non_super_admin_wildcard_grants,
          (SELECT COUNT(*)::integer FROM permissions
           WHERE permission_key IN (
             'dashboard.view', 'users.create', 'events.approve', 'bookings.export',
             'vendors.manage', 'payments.approve', 'posts.view', 'reports.export',
             'notifications.manage', 'settings.manage', 'audit_logs.view',
             'contact.view', 'roles.manage', 'profile.edit'
           )) AS seeded_admin_permissions,
          (SELECT COUNT(*)::integer FROM permissions
           WHERE permission_key = 'dashboard.view') AS dashboard_view_permissions,
          (SELECT COUNT(*)::integer FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
           JOIN permissions p ON p.id = rp.permission_id
           WHERE r.is_admin = TRUE AND r.is_super_admin = FALSE
             AND LOWER(r.name) IN ('admin', 'administrator')
             AND p.permission_key = 'dashboard.view') AS admin_dashboard_grants`,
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
    || !recordedNames.includes('022_add_user_indexes.sql')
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
    || !recordedNames.includes('039_safe_super_admin_bootstrap.sql')
    || !recordedNames.includes('040_posts_archive_view_count.sql')
    || !recordedNames.includes('041_remove_legacy_admin_wildcard_grants.sql')
    || !recordedNames.includes('042_assign_admin_dashboard_view.sql')
    || !recordedNames.includes('043_merge_organizer_vendor_to_provider.sql')
    || !recordedNames.includes('044_main_role_mapping.sql')
    || !recordedNames.includes('046_provider_oauth_role.sql')
    || !recordedNames.includes('054_dashboard_tasks.sql')
    || !recordedNames.includes('055_account_verification_link_tokens.sql')
    || !recordedNames.includes('056_account_email_change_otp_challenges.sql')
    || !recordedNames.includes('078_customer_discover.sql')
    || !recordedNames.includes('079_customer_events_management.sql')
    || !recordedNames.includes('080_customer_engagement_review_photos.sql')
    || !recordedNames.includes('081_customer_support_tickets.sql')
    || !recordedNames.includes('082_customer_settings.sql')
    || !recordedNames.includes('083_provider_dashboard_indexes.sql')
    || !recordedNames.includes('084_provider_booking_management_indexes.sql')
    || !recordedNames.includes('084_provider_event_management.sql')
    || !recordedNames.includes('085_provider_customer_management.sql')
    || !recordedNames.includes('086_provider_support_tickets.sql')
    || !recordedNames.includes('087_provider_event_attendance.sql')
    || !recordedNames.includes('088_product_marketplace.sql')
    || !recordedNames.includes('089_provider_event_archival.sql')
    || !recordedNames.includes('090_customer_profile_address.sql')
    || !recordedNames.includes('090_customer_owned_products.sql')
    || !recordedNames.includes('091_provider_posts_marketplace.sql')
    || postgresApplicationTables.some((tableName) => !publicTableNames.includes(tableName))
    || !publicTableNames.includes('homepage_content')
    || !publicTableNames.includes('posts')
    || !publicTableNames.includes('account_verification_otps')
    || !publicTableNames.includes('dashboard_tasks')
    || !publicTableNames.includes('account_email_change_otp_challenges')
    || !publicTableNames.includes('customer_discover_favorites')
    || !publicTableNames.includes('complaint_messages')
    || !publicTableNames.includes('customer_settings')
    || !publicTableNames.includes('vendor_customer_notes')
    || !publicTableNames.includes('event_media')
    || !publicTableNames.includes('provider_role_migration_history')
    || !publicTableNames.includes('oauth_registration_role_migration_history')
    || !homepageFeaturedColumn.rows[0]?.exists
    || !phoneIndex.rows[0]?.exists
    || verificationColumn.rows[0]?.is_nullable !== 'NO'
    || !String(verificationColumn.rows[0]?.column_default || '').includes('false')
    || !verificationTokenColumn.rows[0]?.exists
    || !customerProductSchema.rows[0]?.has_customer_owner
    || !customerProductSchema.rows[0]?.has_customer_create_key
    || !customerProductSchema.rows[0]?.has_private_images
    || !providerPostSchema.rows[0]?.has_post_type
    || !providerPostSchema.rows[0]?.has_approval_status
    || !providerPostSchema.rows[0]?.has_visibility
    || !providerPostSchema.rows[0]?.has_idempotency_index
    || !providerPostSchema.rows[0]?.has_public_visibility_index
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
    || !rbacIntegrity.rows[0]?.has_user_role_reverse_index
    || rbacIntegrity.rows[0]?.super_admin_roles !== 1
    || rbacIntegrity.rows[0]?.unsafe_admin_roles !== 0
    || rbacIntegrity.rows[0]?.non_super_admin_wildcard_grants !== 0
    || rbacIntegrity.rows[0]?.seeded_admin_permissions !== 14
    || rbacIntegrity.rows[0]?.dashboard_view_permissions !== 1
    || providerRoleIntegrity.rows[0]?.active_provider_roles !== 1
    || providerRoleIntegrity.rows[0]?.remaining_legacy_assignments !== 0
    || providerRoleIntegrity.rows[0]?.missing_provider_assignments !== 0
    || providerRoleIntegrity.rows[0]?.provider_permissions !== 34
    || providerRoleIntegrity.rows[0]?.provider_admin_permissions !== 0
    || providerRoleIntegrity.rows[0]?.active_main_roles !== 3
    || !publicTableNames.includes('schema_migrations')) {
    throw new Error('PostgreSQL schema integrity check failed: expected migration record or core tables are missing.');
  }
  const countsBefore = businessCountsBefore.rows[0];
  const countsAfter = businessCountsAfter.rows[0];
  if (Object.keys(countsBefore).some((key) => String(countsBefore[key]) !== String(countsAfter[key]))) {
    throw new Error('Provider role migrations changed existing user or business data counts.');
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
  console.log(
    `Neon test RBAC: dashboard.view exists; ${rbacIntegrity.rows[0].admin_dashboard_grants} explicit Admin role assignment(s).`,
  );
  console.log(
    `Neon test Provider mapping: ${providerRoleIntegrity.rows[0].provider_permissions} scoped permissions, `
      + `${providerRoleIntegrity.rows[0].remaining_legacy_assignments} legacy assignments, no Admin permissions (PASS).`,
  );
  console.log('Neon test data preservation: users, provider profiles, events, bookings, and payments unchanged (PASS).');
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
