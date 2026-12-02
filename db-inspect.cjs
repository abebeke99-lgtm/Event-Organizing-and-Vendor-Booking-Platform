const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full'
});

pool.query(`SELECT u.id, u.email, u.status, r.name as role_name, r.is_admin, r.is_active as role_is_active FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE LOWER(r.name)='admin' OR LOWER(r.name)='administrator' ORDER BY u.email`, function(err, res) {
  if (err) { console.error('Query error:', err); pool.end(); return; }
  console.log('Admin users:');
  res.rows.forEach(r => console.log(r.id, r.email, r.status, r.role_name, r.is_admin, r.role_is_active));
  pool.end();
});
