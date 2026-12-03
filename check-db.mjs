import dotenv from 'dotenv';
dotenv.config({ path: new URL('../backend/.env', import.meta.url).pathname });
import { createPostgresRuntimePool } from new URL('../backend/src/postgresPool.js', import.meta.url);

const pool = createPostgresRuntimePool();

async function main() {
  try {
    const client = await pool.connect();
    try {
      // Check roles
      const [roles] = await client.query('SELECT * FROM roles ORDER BY name');
      console.log('Roles:', JSON.stringify(roles.rows, null, 2));
      
      // Check users
      const [users] = await client.query('SELECT id, email, status, email_verified FROM users ORDER BY email');
      console.log('Users:', JSON.stringify(users.rows, null, 2));
      
      // Check user roles
      const [userRoles] = await client.query(`
        SELECT u.id, u.email, r.name AS role_name, r.is_admin, r.is_active
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.id
        JOIN roles r ON r.id = ur.role_id
        ORDER BY u.email
      `);
      console.log('User Roles:', JSON.stringify(userRoles.rows, null, 2));
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Database error:', error.message);
  } finally {
    await pool.end();
  }
}

main();
