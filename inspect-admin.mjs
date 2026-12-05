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
      // Find active admin users
      const [admins] = await client.query(`
        SELECT u.id, u.email, u.status, u.registration_review_status,
               r.name AS role_name, r.is_admin, r.is_active AS role_is_active
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(r.name) IN ('admin', 'administrator')
          AND u.status = 'active'
          AND (u.registration_review_status IS NULL OR u.registration_review_status = 'approved')
        ORDER BY u.email
      `);
      console.log('Active approved admin users:');
      console.table(admins.rows.map(r => ({
        email: r.email,
        status: r.status,
        registration_review_status: r.registration_review_status,
        role_name: r.role_name,
        is_admin: r.is_admin,
        role_is_active: r.role_is_active
      })));

      // Find all admin users regardless of status
      const [allAdmins] = await client.query(`
        SELECT u.id, u.email, u.status, u.registration_review_status,
               r.name AS role_name, r.is_admin, r.is_active AS role_is_active
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(r.name) IN ('admin', 'administrator')
        ORDER BY u.email
      `);
      console.log('\\nAll admin users (any status):');
      console.table(allAdmins.rows.map(r => ({
        email: r.email,
        status: r.status,
        registration_review_status: r.registration_review_status,
        role_name: r.role_name,
        is_admin: r.is_admin,
        role_is_active: r.role_is_active
      })));

      // Check for any user with 'admin' role that might have a password
      const [withPassword] = await client.query(`
        SELECT u.id, u.email, u.status, u.password_hash, u.digital_id, u.fid_number,
               r.name AS role_name, r.is_admin, r.is_active AS role_is_active
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        WHERE LOWER(r.name) IN ('admin', 'administrator')
          AND u.password_hash IS NOT NULL
          AND u.password_hash != ''
        ORDER BY u.email
      `);
      console.log('\\nAdmin users with password hashes:');
      console.table(withPassword.rows.map(r => ({
        email: r.email,
        hasPassword: r.password_hash ? 'yes' : 'no',
        status: r.status,
        role_name: r.role_name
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
