const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full'
});

// Check admin users with password hashes
pool.query(`SELECT u.id, u.email, u.status, r.name as role_name, r.is_admin, r.is_active as role_is_active, u.password_hash IS NOT NULL as has_password_hash, u.password_hash FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE LOWER(r.name)='admin' AND u.password_hash IS NOT NULL ORDER BY u.email`, function(err, res) {
  if (err) { console.error('Query error:', err); pool.end(); return; }
  console.log('Admin users WITH password hashes:');
  res.rows.forEach(r => console.log(r.id, r.email, r.status, r.role_name, 'has_hash:', r.has_password_hash, 'hash_len:', r.password_hash ? r.password_hash.length : 0));
  pool.end();
});

// Also check all admin users without password hash filter
pool.query(`SELECT u.id, u.email, u.status, r.name as role_name, r.is_admin, r.is_active as role_is_active, u.password_hash IS NOT NULL as has_password_hash FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id WHERE LOWER(r.name)='admin' ORDER BY u.email`, function(err, res2) {
  if (err) { console.error('Query error:', err2); pool.end(); return; }
  console.log('\\nAll admin users hash status:');
  res2.rows.forEach(r => console.log(r.id.substring(0,8), r.email.substring(0,40), r.status, r.role_name, 'has_hash:', r.has_password_hash));
  pool.end();
});
