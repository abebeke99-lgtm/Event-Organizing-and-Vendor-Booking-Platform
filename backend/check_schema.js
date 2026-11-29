import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'users' ORDER BY ordinal_position");
    console.log('Users schema:');
    t.rows.forEach(c => console.log('  ', c.column_name, c.data_type, c.is_nullable));
    const r = await pool.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'roles' ORDER BY ordinal_position");
    console.log('Roles schema:');
    r.rows.forEach(c => console.log('  ', c.column_name, c.data_type, c.is_nullable));
    const nr = await pool.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'notifications' ORDER BY ordinal_position");
    console.log('Notifications schema:');
    nr.rows.forEach(c => console.log('  ', c.column_name, c.data_type, c.is_nullable));
    const ar = await pool.query("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'audit_logs' ORDER BY ordinal_position");
    console.log('Audit logs schema:');
    ar.rows.forEach(c => console.log('  ', c.column_name, c.data_type, c.is_nullable));
  } catch(e) {
    console.error('Error:', e.message);
  }
})