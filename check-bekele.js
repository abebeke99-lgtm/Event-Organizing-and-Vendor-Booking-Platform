const { Pool } = require('pg');
const { getDatabaseConnectionString } = require('./scripts/database/localPostgresConnection.cjs');

const email = process.env.CHECK_USER_EMAIL?.trim();
if (!email) throw new Error('Set CHECK_USER_EMAIL in the process environment before running this check.');

const pool = new Pool({ connectionString: getDatabaseConnectionString() });

async function main() {
  try {
    const { rows } = await pool.query(
      'SELECT status, email_verified FROM users WHERE LOWER(email) = LOWER($1)',
      [email],
    );
    console.log({ accountFound: rows.length > 0, status: rows[0]?.status ?? null, emailVerified: rows[0]?.email_verified ?? null });
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Account diagnostic failed:', error.code || error.name || 'UNKNOWN');
  process.exitCode = 1;
});
