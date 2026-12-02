import '../../backend/src/lib/environment.js';
import {
  createPostgresDatabase,
  formatPostgresError,
  getPostgresFailureCode,
} from '../../backend/src/postgresDb.js';
import { loadNeonTestEnvironment } from '../../backend/src/lib/neonTestEnvironment.js';
import { runPostgresMigrations } from '../../backend/src/lib/postgresMigrate.js';

const suppliedArguments = process.argv.slice(2);
const targets = {
  'eventhub-postgresql-test-production': {
    project: 'eventhub-postgresql-test',
    branchName: 'production',
    branchId: 'br-round-resonance-be3huel0',
    endpointId: 'ep-hidden-boat-beduoeec',
    pooledHost: 'ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech',
    directHost: 'ep-hidden-boat-beduoeec.c-9.us-east-2.aws.neon.tech',
    environment: 'configured',
  },
  'eventhub-postgresql-test-eventhub-test': {
    project: 'eventhub-postgresql-test',
    branchName: 'eventhub-test',
    branchId: 'br-shy-sea-be54rb1x',
    endpointId: 'ep-delicate-wave-be0gphys',
    pooledHost: 'ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech',
    directHost: 'ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech',
    environment: 'neon-test',
  },
};
const targetArgument = suppliedArguments.find((argument) => argument.startsWith('--target='));
const targetName = targetArgument?.slice('--target='.length);
const expectedTarget = targets[targetName];
if (suppliedArguments.length !== 2
  || !expectedTarget
  || !suppliedArguments.includes('--authorize-additive-028')) {
  console.error(
    'Refusing to apply the posts migration. Pass exactly '
      + 'one approved --target and --authorize-additive-028.',
  );
  process.exit(2);
}

const seedTitles = [
  'Welcome to EventHub',
  'Plan your celebration with confidence',
  'Meet the local vendors making moments memorable',
  'A fresh season of event inspiration',
  'Celebrate the people behind every great event',
  'Explore seasonal offers on EventHub',
];

function assertConfiguredTarget(name, value, expectedHost) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is missing or is not a valid PostgreSQL URL.`);
  }
  const database = decodeURIComponent(url.pathname.slice(1));
  if (url.hostname !== expectedHost || database !== 'eventhub') {
    throw new Error(`${name} does not match the explicitly approved Neon endpoint and database.`);
  }
}

let database;
try {
  const environment = expectedTarget.environment === 'neon-test'
    ? await loadNeonTestEnvironment()
    : process.env;
  if (environment.DB_DIALECT?.trim() !== 'postgres') {
    throw new Error('DB_DIALECT must be postgres.');
  }
  assertConfiguredTarget('DATABASE_URL', environment.DATABASE_URL, expectedTarget.pooledHost);
  assertConfiguredTarget('DIRECT_URL', environment.DIRECT_URL, expectedTarget.directHost);

  database = createPostgresDatabase(environment);
  await database.verifyMigrationConnection();
  const targetResult = await database.migrationAdapter.query(`
    SELECT current_database() AS database_name,
      current_setting('neon.branch_id', true) AS branch_id,
      current_setting('neon.endpoint_id', true) AS endpoint_id,
      to_regclass('public.schema_migrations') IS NOT NULL AS has_migration_table,
      to_regclass('public.users') IS NOT NULL AS has_users_table,
      to_regclass('public.posts') IS NOT NULL AS has_posts_table
  `);
  const target = targetResult.rows[0];
  if (target.database_name !== 'eventhub'
    || target.branch_id !== expectedTarget.branchId
    || target.endpoint_id !== expectedTarget.endpointId) {
    throw new Error('The active Neon connection does not match the approved project, database, and branch.');
  }
  if (!target.has_migration_table || !target.has_users_table) {
    throw new Error('The existing migration ledger or users table is missing; refusing the migration.');
  }

  const migrationRecord = await database.migrationAdapter.query(
    'SELECT migration_name FROM public.schema_migrations WHERE migration_name = $1',
    ['028_posts.sql'],
  );
  if (target.has_posts_table && migrationRecord.rowCount === 0) {
    throw new Error('A posts table exists without its 028 migration record; refusing to alter it.');
  }

  console.log(
    `Verified Neon project ${expectedTarget.project}, database ${target.database_name}, `
      + `branch ${expectedTarget.branchName} (${target.branch_id}).`,
  );
  const applied = await runPostgresMigrations(database, {
    allowedMigrations: ['028_posts.sql'],
  });
  console.log(applied.length
    ? `Applied only: ${applied.join(', ')}.`
    : 'Migration 028_posts.sql was already applied; no migration SQL was rerun.');

  const indexResult = await database.migrationAdapter.query(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'posts'
     ORDER BY indexname`,
  );
  const indexes = new Set(indexResult.rows.map((row) => row.indexname));
  const requiredIndexes = [
    'idx_posts_status_featured_published',
    'idx_posts_category',
  ];
  if (requiredIndexes.some((indexName) => !indexes.has(indexName))) {
    throw new Error('Post migration verification failed: one or more posts indexes are missing.');
  }

  const seedResult = await database.migrationAdapter.query(
    `SELECT COUNT(*)::integer AS count,
      COUNT(DISTINCT title)::integer AS distinct_count,
      COUNT(*) FILTER (WHERE status = 'published')::integer AS published_count,
      COUNT(*) FILTER (WHERE is_featured)::integer AS featured_count
     FROM public.posts WHERE title = ANY($1::text[])`,
    [seedTitles],
  );
  const seeds = seedResult.rows[0];
  if (seeds.count !== seedTitles.length
    || seeds.distinct_count !== seedTitles.length
    || seeds.published_count !== seedTitles.length
    || seeds.featured_count !== 2) {
    throw new Error('Post migration verification failed: expected six unique published seed posts, including two featured.');
  }

  console.log(
    `Verified posts table, indexes ${requiredIndexes.join(', ')}, `
      + `${seeds.count} unique published seeds (${seeds.featured_count} featured).`,
  );
} catch (error) {
  const isPostgresError = Boolean(error?.code || error?.cause?.code);
  const failureCode = isPostgresError ? getPostgresFailureCode(error) : 'POSTS_MIGRATION_FAILED';
  const message = isPostgresError ? formatPostgresError(error) : error.message;
  console.error(`Posts migration failed [${failureCode}]: ${message}`);
  process.exitCode = 1;
} finally {
  if (database) {
    try {
      await database.close();
    } catch (error) {
      console.error(`Failed to close PostgreSQL migration connections: ${formatPostgresError(error)}`);
      process.exitCode = 1;
    }
  }
}
