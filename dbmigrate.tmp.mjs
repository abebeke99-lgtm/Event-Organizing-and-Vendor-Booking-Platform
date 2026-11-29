import './backend/src/lib/environment.js';
import { createPostgresDatabase } from './backend/src/postgresDb.js';
import { runPostgresMigrations } from './backend/src/lib/postgresMigrate.js';

const database = createPostgresDatabase(process.env);
const allowed = [
  '045_assign_admin_permissions.sql',
  '046_provider_oauth_role.sql',
  '047_provider_dashboard_permissions.sql',
];
try {
  const identity = await database.verifyMigrationConnection();
  console.log('target:', identity.database_name, identity.server_version.split(',')[0]);
  const applied = await runPostgresMigrations(database, { allowedMigrations: allowed });
  console.log('applied migrations:', applied.length ? applied.join(', ') : 'none (already recorded)');
} finally {
  await database.close();
}
