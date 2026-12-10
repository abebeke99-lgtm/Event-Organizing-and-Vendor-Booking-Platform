import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';
import { createPostgresDatabase, formatPostgresError, getPostgresFailureCode } from '../../backend/src/postgresDb.js';
import { postgresApplicationTables } from '../../backend/src/lib/postgresSchema.js';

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
  console.log(`Applied Neon test migrations: ${appliedMigrations.rows.map((row) => row.migration_name).join(', ') || '(none)'}.`);
  const identityColumns = await database.runtimeAdapter.query(
    `SELECT column_name, is_nullable
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name IN (
         'digital_id', 'fid_number', 'username', 'terms_accepted_at', 'full_name', 'email', 'password_hash'
       )`,
  );
  const verificationColumns = await database.runtimeAdapter.query(
    `SELECT column_name, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'users'
       AND column_name IN ('email_verified', 'profile_photo_object_key', 'profile_photo_sha256')`,
  );
  const verificationLinkColumn = await database.runtimeAdapter.query(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'account_verification_otps'
         AND column_name = 'verification_token_hash'
     ) AS has_token_hash`,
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
  const postsMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '040_posts_archive_view_count.sql',
  );
  const adminPermissionMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '041_remove_legacy_admin_wildcard_grants.sql',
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
  const contentCategoriesMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '064_admin_content_categories.sql',
  );
  const contentCategoriesSchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.content_categories') IS NOT NULL AS has_table,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'content_categories_normalized_name_idx'
       ) AS has_normalized_name_index,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'posts'
           AND column_name = 'category' AND character_maximum_length >= 120
       ) AS posts_category_width,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'homepage_content'
           AND column_name = 'category' AND character_maximum_length >= 120
       ) AS homepage_category_width`,
  );
  const contentCategoriesSchemaValid = contentCategoriesMigrationApplied
    && contentCategoriesSchema.rows[0]?.has_table
    && contentCategoriesSchema.rows[0]?.has_normalized_name_index
    && contentCategoriesSchema.rows[0]?.posts_category_width
    && contentCategoriesSchema.rows[0]?.homepage_category_width;
  console.log(`Neon test content categories schema: migration 064 ${contentCategoriesSchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!contentCategoriesSchemaValid) {
    const error = new Error(
      'The isolated Neon content category schema is missing migration 064, its normalized name index, or the dynamic category widths.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const loyaltyMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '065_admin_loyalty_programs.sql',
  );
  const loyaltySchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.loyalty_programs') IS NOT NULL AS has_table,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'loyalty_programs_normalized_name_idx'
       ) AS has_normalized_name_index`,
  );
  const loyaltySchemaValid = loyaltyMigrationApplied
    && loyaltySchema.rows[0]?.has_table
    && loyaltySchema.rows[0]?.has_normalized_name_index;
  console.log(`Neon test loyalty programs schema: migration 065 ${loyaltySchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!loyaltySchemaValid) {
    const error = new Error(
      'The isolated Neon loyalty program schema is missing migration 065, its table, or its normalized name index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const notificationCampaignMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '066_admin_notification_campaigns.sql',
  );
  const notificationCampaignSchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.notification_campaigns') IS NOT NULL AS has_table,
       EXISTS (
         SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'notifications'
           AND column_name = 'campaign_id'
       ) AS has_notification_campaign_link,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'notification_campaigns_status_schedule_idx'
       ) AS has_schedule_index`,
  );
  const notificationCampaignSchemaValid = notificationCampaignMigrationApplied
    && notificationCampaignSchema.rows[0]?.has_table
    && notificationCampaignSchema.rows[0]?.has_notification_campaign_link
    && notificationCampaignSchema.rows[0]?.has_schedule_index;
  console.log(`Neon test notification campaign schema: migration 066 ${notificationCampaignSchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!notificationCampaignSchemaValid) {
    const error = new Error(
      'The isolated Neon notification campaign schema is missing migration 066, its table, campaign link, or schedule index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const loyaltyPointsMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '067_admin_loyalty_points.sql',
  );
  const loyaltyPointsSchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.loyalty_points_accounts') IS NOT NULL AS has_accounts_table,
       to_regclass('public.loyalty_points_transactions') IS NOT NULL AS has_transactions_table,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'loyalty_points_transactions_user_created_idx'
       ) AS has_transactions_index,
       EXISTS (
         SELECT 1 FROM permissions WHERE permission_key = 'loyalty.adjust'
       ) AS has_adjust_permission`,
  );
  const loyaltyPointsSchemaValid = loyaltyPointsMigrationApplied
    && loyaltyPointsSchema.rows[0]?.has_accounts_table
    && loyaltyPointsSchema.rows[0]?.has_transactions_table
    && loyaltyPointsSchema.rows[0]?.has_transactions_index
    && loyaltyPointsSchema.rows[0]?.has_adjust_permission;
  console.log(`Neon test loyalty points schema: migration 067 ${loyaltyPointsSchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!loyaltyPointsSchemaValid) {
    const error = new Error(
      'The isolated Neon loyalty points schema is missing migration 067, its tables, transaction index, or adjustment permission.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const customerTasksMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '052_customer_dashboard_tasks.sql',
  );
  const customerTasksSchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.customer_dashboard_tasks') IS NOT NULL AS has_table,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'idx_customer_dashboard_tasks_user_status_created'
       ) AS has_owner_status_index`,
  );
  const customerTasksSchemaValid = customerTasksMigrationApplied
    && customerTasksSchema.rows[0]?.has_table
    && customerTasksSchema.rows[0]?.has_owner_status_index;
  console.log(`Neon test customer dashboard tasks schema: migration 052 ${customerTasksSchemaValid ? 'PASS' : 'INCOMPLETE'}.`);
  if (!customerTasksSchemaValid) {
    const error = new Error(
      'The isolated Neon customer dashboard task schema is missing migration 052 or its ownership/status index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const dashboardTasksMigrationApplied = appliedMigrations.rows.some(
    (row) => row.migration_name === '054_dashboard_tasks.sql',
  );
  const dashboardTasksSchema = await database.runtimeAdapter.query(
    `SELECT
       to_regclass('public.dashboard_tasks') IS NOT NULL AS has_table,
       EXISTS (
         SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname = 'idx_dashboard_tasks_user_status_created'
       ) AS has_owner_status_index`,
  );
  if (!dashboardTasksMigrationApplied
    || !dashboardTasksSchema.rows[0]?.has_table
    || !dashboardTasksSchema.rows[0]?.has_owner_status_index) {
    const error = new Error(
      'The isolated Neon administrator dashboard task schema is missing migration 054 or its ownership/status index.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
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
  const rbacSchema = await database.runtimeAdapter.query(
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
  const rbacRoleIntegrity = rbacSchema.rows[0].has_super_admin_column
    ? await database.runtimeAdapter.query(
      `SELECT
          (SELECT COUNT(*)::integer FROM roles WHERE is_super_admin = TRUE) AS super_admin_roles,
          (SELECT COUNT(*)::integer FROM roles
           WHERE is_admin = TRUE AND LOWER(name) IN ('admin', 'administrator')
             AND is_super_admin = TRUE) AS unsafe_admin_roles,
          (SELECT COUNT(*)::integer FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
           JOIN permissions p ON p.id = rp.permission_id
           WHERE r.is_super_admin = FALSE
             AND p.permission_key IN ('admin:*', 'admin.*', '*')) AS non_super_admin_wildcard_grants`,
    )
    : { rows: [{ super_admin_roles: 0, unsafe_admin_roles: 0 }] };
  const rbacIntegrity = {
    rows: [{ ...rbacSchema.rows[0], ...rbacRoleIntegrity.rows[0] }],
  };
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
  const providerMigrationsApplied = [
    '043_merge_organizer_vendor_to_provider.sql',
    '044_main_role_mapping.sql',
    '046_provider_oauth_role.sql',
  ]
    .every((migrationName) => appliedMigrations.rows.some((row) => row.migration_name === migrationName));
  if (!providerMigrationsApplied
    || !actualTables.has('provider_role_migration_history')
    || !actualTables.has('oauth_registration_role_migration_history')) {
    const error = new Error(
      'Provider role consolidation migrations 043, 044, and 046 have not been verified on isolated Neon.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const oauthRoleIntegrity = await database.runtimeAdapter.query(
    `SELECT
       EXISTS (
         SELECT 1 FROM pg_constraint
         WHERE connamespace = 'public'::regnamespace
           AND conrelid = 'public.oauth_login_states'::regclass
           AND conname = 'oauth_login_states_registration_role_check'
           AND convalidated = TRUE
           AND pg_get_constraintdef(oid) ILIKE '%customer%'
           AND pg_get_constraintdef(oid) ILIKE '%provider%'
           AND pg_get_constraintdef(oid) NOT ILIKE '%organizer%'
           AND pg_get_constraintdef(oid) NOT ILIKE '%vendor%'
       ) AS has_canonical_registration_role_check,
       (SELECT COUNT(*)::integer FROM oauth_login_states
        WHERE registration_role IN ('organizer', 'vendor')) AS legacy_registration_roles`,
  );
  if (!oauthRoleIntegrity.rows[0]?.has_canonical_registration_role_check
    || oauthRoleIntegrity.rows[0].legacy_registration_roles !== 0) {
    const error = new Error(
      'Provider OAuth migration 046 left a legacy registration role or an invalid role constraint.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  const providerRoleIntegrity = await database.runtimeAdapter.query(
    `SELECT
       (SELECT COUNT(*)::integer FROM roles
        WHERE LOWER(TRIM(name)) = 'provider' AND is_active = TRUE AND main_role = 'provider') AS provider_roles,
       (SELECT COUNT(*)::integer FROM user_roles ur
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(TRIM(r.name)) IN (
          'organizer', 'event organizer', 'event_organizer', 'event-organizer', 'vendor'
        )) AS legacy_assignments,
       (SELECT COUNT(*)::integer FROM provider_role_migration_history h
        LEFT JOIN user_roles ur ON ur.user_id = h.user_id AND ur.role_id = h.provider_role_id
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
            OR p.permission_key IN ('payments.refund', 'bookings.export', 'reports.export'))) AS admin_permissions,
       (SELECT COUNT(DISTINCT main_role)::integer FROM roles
        WHERE is_active = TRUE AND main_role IN ('admin', 'provider', 'customer')) AS main_roles`,
  );
  const roleIntegrity = providerRoleIntegrity.rows[0];
  if (roleIntegrity.provider_roles !== 1
    || roleIntegrity.legacy_assignments !== 0
    || roleIntegrity.missing_provider_assignments !== 0
    || roleIntegrity.provider_permissions !== 34
    || roleIntegrity.admin_permissions !== 0
    || roleIntegrity.main_roles !== 3) {
    const error = new Error(
      'The Provider role mapping is incomplete, retains legacy assignments, or grants administrative permissions.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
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
  if (identityNullability.get('digital_id') !== 'NO'
    || identityNullability.get('fid_number') !== 'YES'
    || identityNullability.get('username') !== 'YES'
    || identityNullability.get('terms_accepted_at') !== 'YES'
    || identityNullability.get('full_name') !== 'YES'
    || identityNullability.get('email') !== 'YES'
    || identityNullability.get('password_hash') !== 'YES'
    || identityIntegrity.rows[0].missing_digital_ids !== 0
    || !identityIntegrity.rows[0].has_unique_digital_id
    || !identityIntegrity.rows[0].has_unique_username
    || !appliedMigrations.rows.some((row) => row.migration_name === '018_user_digital_and_fid_ids.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '019_usernames_and_terms_acceptance.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '022_add_user_indexes.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '031_optional_registration_details.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '033_account_email_verification.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '034_r2_file_metadata.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '035_notification_socket_delivery.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '037_eventhub_office_location.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '038_dynamic_admin_rbac.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '039_safe_super_admin_bootstrap.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '042_assign_admin_dashboard_view.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '043_merge_organizer_vendor_to_provider.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '044_main_role_mapping.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '046_provider_oauth_role.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '048_eventhub_support_contact_defaults.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '050_provider_post_permissions.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '086_provider_support_tickets.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '087_provider_event_attendance.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '088_product_marketplace.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '089_provider_event_archival.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '090_customer_profile_address.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '090_customer_owned_products.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '091_provider_posts_marketplace.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '053_allow_passwordless_invited_users.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '054_dashboard_tasks.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '055_account_verification_link_tokens.sql')
    || !appliedMigrations.rows.some((row) => row.migration_name === '056_account_email_change_otp_challenges.sql')
    || !adminPermissionMigrationApplied
    || !actualTables.has('account_verification_otps')
    || !actualTables.has('dashboard_tasks')
    || !actualTables.has('account_email_change_otp_challenges')
    || !verificationLinkColumn.rows[0]?.has_token_hash
    || !customerProductSchema.rows[0]?.has_customer_owner
    || !customerProductSchema.rows[0]?.has_customer_create_key
    || !customerProductSchema.rows[0]?.has_private_images
    || !providerPostSchema.rows[0]?.has_post_type
    || !providerPostSchema.rows[0]?.has_approval_status
    || !providerPostSchema.rows[0]?.has_visibility
    || !providerPostSchema.rows[0]?.has_idempotency_index
    || !providerPostSchema.rows[0]?.has_public_visibility_index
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
    || !rbacIntegrity.rows[0]?.has_user_role_reverse_index
    || rbacIntegrity.rows[0]?.super_admin_roles !== 1
    || rbacIntegrity.rows[0]?.unsafe_admin_roles !== 0
    || rbacIntegrity.rows[0]?.non_super_admin_wildcard_grants !== 0
    || rbacIntegrity.rows[0]?.seeded_admin_permissions !== 14
    || rbacIntegrity.rows[0]?.dashboard_view_permissions !== 1) {
    const error = new Error(
      'The isolated Neon user identity or authentication schema is missing required columns, values, or uniqueness.',
    );
    error.code = 'DB_SCHEMA_INCOMPLETE';
    throw error;
  }
  console.log('Neon test user/auth schema: unique identities and nullable passwordless invitation hashes verified (PASS).');
  console.log(
    `Neon test RBAC schema: dedicated Super Administrator role, dashboard.view seeded, `
      + `${rbacIntegrity.rows[0].admin_dashboard_grants} explicit Admin role assignment(s), `
      + 'non-super admin wildcard grants removed (PASS).',
  );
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
