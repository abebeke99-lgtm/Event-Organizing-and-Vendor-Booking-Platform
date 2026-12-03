import { loadNeonTestEnvironment, NEON_TEST_DATABASE_NAME } from '../../backend/src/lib/neonTestEnvironment.js';
import { createPostgresDatabase } from '../../backend/src/postgresDb.js';

const targetEmail = 'bbbbb@gmail.com';

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to update an account in production.');
  }

  const environment = await loadNeonTestEnvironment();
  const database = createPostgresDatabase(environment);
  try {
    const identity = await database.verifyRuntimeConnection();
    if (identity.database_name !== NEON_TEST_DATABASE_NAME) {
      throw new Error('Refusing to update an unexpected database.');
    }

    const columns = await database.runtimeAdapter.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'users'
         AND column_name IN ('email_verified', 'verified_at')`,
    );
    const availableColumns = new Set(columns.rows.map((row) => row.column_name));
    if (!availableColumns.has('email_verified')) {
      throw new Error('The target database does not have the email_verified column.');
    }

    const verifiedAtUpdate = availableColumns.has('verified_at') ? ', verified_at = NOW()' : '';
    const result = await database.runtimeAdapter.query(
      `UPDATE public.users
       SET email_verified = TRUE${verifiedAtUpdate}
       WHERE id = (
         SELECT id FROM public.users
         WHERE LOWER(email) = LOWER($1)
         ORDER BY id
         LIMIT 1
       )
         AND LOWER(email) = LOWER($1)
         AND email_verified = FALSE
         AND $2::text <> 'production'
         AND current_database() = 'eventhub'`,
      [targetEmail, process.env.NODE_ENV || 'unset'],
    );
    if (result.rowCount !== 1) {
      throw new Error(`Expected exactly one unverified account row; affected ${result.rowCount}.`);
    }
    console.log(`Affected rows: ${result.rowCount}`);
  } finally {
    await database.close?.();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
