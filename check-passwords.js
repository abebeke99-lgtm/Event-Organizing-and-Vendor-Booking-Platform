const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const { getDatabaseConnectionString } = require('./scripts/database/localPostgresConnection.cjs');

const email = process.env.CHECK_USER_EMAIL?.trim();
const password = process.env.CHECK_USER_PASSWORD;
if (!email || !password) throw new Error('Set CHECK_USER_EMAIL and CHECK_USER_PASSWORD in the process environment.');

const pool = new Pool({ connectionString: getDatabaseConnectionString() });

async function main() {
  try {
    const { rows } = await pool.query(
      'SELECT password_hash FROM users WHERE LOWER(email) = LOWER($1)',
      [email],
    );
    const hash = rows[0]?.password_hash;
    console.log({ accountFound: rows.length > 0, passwordConfigured: Boolean(hash), passwordMatches: hash ? await bcrypt.compare(password, hash) : false });
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Password check failed:', error.code || error.name || 'UNKNOWN');
  process.exitCode = 1;
});
