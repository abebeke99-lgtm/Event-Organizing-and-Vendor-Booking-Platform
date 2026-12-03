const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  try {
    // Check roles
    const { rows: roles } = await pool.query('SELECT * FROM roles ORDER BY name');
    console.log('=== ROLES ===');
    console.log(JSON.stringify(roles, null, 2));
    
    // Check users
    const { rows: users } = await pool.query('SELECT id, email, status, email_verified FROM users ORDER BY email');
    console.log('=== USERS ===');
    console.log(JSON.stringify(users, null, 2));
    
    // Check user roles
    const { rows: userRoles } = await pool.query(`
      SELECT u.id, u.email, r.name AS role_name, r.is_admin, r.is_active
      FROM users u
      JOIN user_roles ur ON ur.user_id = u.id
      JOIN roles r ON r.id = ur.role_id
      ORDER BY u.email
    `);
    console.log('=== USER ROLES ===');
    console.log(JSON.stringify(userRoles, null, 2));
    
    // Check permissions
    const { rows: permissions } = await pool.query('SELECT * FROM permissions ORDER BY permission_key');
    console.log('=== PERMISSIONS ===');
    console.log(JSON.stringify(permissions, null, 2));
    
    // Check role_permissions
    const { rows: rolePerms } = await pool.query(`
      SELECT rp.role_id, p.permission_key
      FROM role_permissions rp
      JOIN permissions p ON p.id = rp.permission_id
      ORDER BY rp.role_id, p.permission_key
    `);
    console.log('=== ROLE PERMISSIONS ===');
    console.log(JSON.stringify(rolePerms, null, 2));
    
    // Check sessions
    const { rows: sessions } = await pool.query('SELECT * FROM user_sessions LIMIT 5');
    console.log('=== USER SESSIONS (first 5) ===');
    console.log(JSON.stringify(sessions, null, 2));
    
    const { rows: adminSessions } = await pool.query('SELECT * FROM admin_sessions LIMIT 5');
    console.log('=== ADMIN SESSIONS (first 5) ===');
    console.log(JSON.stringify(adminSessions, null, 2));
  } catch (error) {
    console.error('Database error:', error.message);
  } finally {
    await pool.end();
  }
}

main();
