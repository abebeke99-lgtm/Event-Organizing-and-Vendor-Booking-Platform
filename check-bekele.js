const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Check if bekele@gmail.com exists
  const { rows: users } = await pool.query(
    "SELECT id, email, status, email_verified, password_hash FROM users WHERE email = 'bekele@gmail.com'"
  );
  console.log('bekele@gmail.com user:', users[0] || 'NOT FOUND');
  
  // Check all users
  const { rows: allUsers } = await pool.query('SELECT id, email, status, email_verified, password_hash, is_super FROM users ORDER BY email');
  console.log('\nAll users:');
  allUsers.forEach(u => console.log(`  ${u.email} | status:${u.status} | verified:${u.email_verified} | is_super:${u.is_super}`));
  
  // Check roles
  const { rows: roles } = await pool.query('SELECT * FROM roles ORDER BY name');
  console.log('\nRoles:');
  roles.forEach(r => console.log(`  ${r.name} | is_active:${r.is_active} | is_admin:${r.is_admin}`));
  
  // Check user-roles assignments
  const { rows: userRoles } = await pool.query(
    "SELECT u.email, r.name AS role_name, r.is_admin, r.is_active " +
    "FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id ORDER BY u.email"
  );
  console.log('\nUser roles:');
  userRoles.forEach(ur => console.log(`  ${ur.email} | role:${ur.role_name} | is_admin:${ur.is_admin} | is_active:${ur.is_active}`));
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
