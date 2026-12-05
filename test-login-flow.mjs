import { Pool } from 'pg';
import postgresConnection from './scripts/database/localPostgresConnection.cjs';
const { getDatabaseConnectionString } = postgresConnection;
const pool = new Pool({ connectionString: getDatabaseConnectionString() });

async function main() {
  const client = await pool.connect();
  try {
    // Test with admin-b8b86f876e59@eventhub.test
    const [rows] = await client.query(
      `SELECT u.id, u.full_name, u.email, u.password_hash, u.status, r.name as role_name, r.is_admin, r.is_active as role_is_active 
       FROM users u 
       JOIN user_roles ur ON ur.user_id = u.id 
       JOIN roles r ON r.id = ur.role_id 
       WHERE LOWER(u.email) = 'admin-b8b86f876e59@eventhub.test'`
    );
    const user = rows[0];
    console.log('User found:');
    console.log('  id:', user.id);
    console.log('  email:', user.email);
    console.log('  status:', user.status);
    console.log('  role_name:', user.role_name);
    console.log('  is_admin:', user.is_admin);
    console.log('  role_is_active:', user.role_is_active);
    console.log('  Number(is_admin):', Number(user.is_admin));
    console.log('  mainRole calculation:', Number(user.is_admin) ? 'admin' : 'null (from getMainRoleName)');
  } catch (e) {
    console.error('Error:', e.message);
  } finally {
    client.release();
    pool.end();
  }
}
main();
