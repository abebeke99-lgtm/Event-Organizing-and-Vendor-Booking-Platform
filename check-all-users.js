const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Check all users
  const { rows: allUsers } = await pool.query('SELECT id, email, status, email_verified, password_hash FROM users ORDER BY email');
  console.log('All users:');
  allUsers.forEach(u => {
    const isAdmin = u.email === 'bekele@gmail.com' || u.email === 'admin-fix@eventhub.test';
    console.log(`  ${u.email} | id:${u.id} | status:${u.status} | verified:${u.email_verified} | admin:${isAdmin}`);
  });
  
  // Check roles
  const { rows: roles } = await pool.query('SELECT id, name, is_admin, is_active FROM roles ORDER BY name');
  console.log('\nRoles:');
  roles.forEach(r => console.log(`  ${r.name} | is_admin:${r.is_admin} | is_active:${r.is_active}`));
  
  // Check user-roles assignments
  const { rows: userRoles } = await pool.query(
    "SELECT u.email, r.name AS role_name, r.is_admin AS r_is_admin, r.is_active AS r_is_active " +
    "FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id ORDER BY u.email"
  );
  console.log('\nUser roles:');
  userRoles.forEach(ur => console.log(`  ${ur.email} | role:${ur.role_name} | is_admin:${ur.r_is_admin} | is_active:${ur.r_is_active}`));
  
  // Check permissions
  const { rows: permissions } = await pool.query('SELECT * FROM permissions ORDER BY permission_key');
  console.log('\nPermissions count:', permissions.length);
  
  // Check role-permissions
  const { rows: rolePerms } = await pool.query(
    "SELECT rp.role_id, p.permission_key FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id ORDER BY rp.role_id, p.permission_key"
  );
  console.log('\nRole-permissions:');
  rolePerms.forEach(rp => console.log(`  role_id:${rp.role_id} | ${rp.permission_key}`));
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
