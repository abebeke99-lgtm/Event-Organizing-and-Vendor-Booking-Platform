const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  const { rows: users } = await pool.query(
    "SELECT id, email, status, email_verified FROM users WHERE email IN ('admin-fix@eventhub.test', 'customer@example.com', 'vendor@example.com') ORDER BY email"
  );
  console.log('=== SPECIFIC USERS ===');
  users.forEach(u => console.log(u.email, 'status:', u.status, 'email_verified:', u.email_verified));
  
  const { rows: userRoles } = await pool.query(
    "SELECT u.id, u.email, r.name AS role_name, r.is_admin, r.is_active " +
    "FROM users u " +
    "JOIN user_roles ur ON ur.user_id = u.id " +
    "JOIN roles r ON r.id = ur.role_id " +
    "WHERE u.email IN ('admin-fix@eventhub.test', 'customer@example.com', 'vendor@example.com')"
  );
  console.log('=== USER ROLES ===');
  userRoles.forEach(ur => console.log(ur.email, 'role:', ur.role_name, 'is_admin:', ur.is_admin, 'is_active:', ur.is_active));
  
  const { rows: roles } = await pool.query(
    "SELECT * FROM roles WHERE name IN ('admin', 'customer', 'provider') ORDER BY name"
  );
  console.log('=== CANONICAL ROLES ===');
  roles.forEach(r => console.log(r.name, 'is_active:', r.is_active, 'is_admin:', r.is_admin));
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
