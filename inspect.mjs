import { Pool } from 'pg';
import postgresConnection from './scripts/database/localPostgresConnection.cjs';
const { getDatabaseConnectionString } = postgresConnection;
const pool = new Pool({
  connectionString: getDatabaseConnectionString()
});

pool.on('error', (err) => console.error('Pool error:', err));

async function main() {
  try {
    const client = await pool.connect();
    try {
      const [users] = await client.query(`
        SELECT u.id, u.email, u.status, u.registration_review_status,
               r.name AS role_name, r.is_admin, r.is_active AS role_is_active
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(r.name) IN ('admin', 'administrator')
        ORDER BY u.email
      `);
      console.log('Users with admin/administrator roles:');
      console.table(users.rows.map(r => ({
        email: r.email,
        status: r.status,
        registration_review_status: r.registration_review_status,
        role_name: r.role_name,
        is_admin: r.is_admin,
        role_is_active: r.role_is_active
      })));
      await client.release();
    } catch (e) {
      console.error('Error:', e.message);
    }
    pool.end();
  } catch (e) {
    console.error('Pool Error:', e.message);
  }
}
main();
