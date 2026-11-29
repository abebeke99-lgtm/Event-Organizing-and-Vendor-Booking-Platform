import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query('SELECT id, name, is_admin, is_active, is_super_admin FROM roles ORDER BY id');
    console.log('Roles:');
    t.rows.forEach(r => console.log('  ID:', r.id, 'Name:', r.name, 'is_admin:', r.is_admin, 'is_active:', r.is_active, 'is_super_admin:', r.is_super_admin));
    const ut = await pool.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_users_phone'");
    console.log('\nPhone index:', ut.rows[0] ? ut.rows[0].indexdef : 'NOT FOUND');
    const ct = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'is_super_admin'");
    console.log('\nis_super_admin column:', ct.rows.length > 0 ? 'EXISTS' : 'MISSING');
    const rt = await pool.query("SELECT COUNT(*) AS cnt FROM schema_migrations WHERE migration_name LIKE '032%' OR migration_name LIKE '038%' OR migration_name LIKE '039%'");
    console.log('\nApplied migrations 032/038/039:', rt.rows[0] ? rt.rows[0].cnt : 'N/A');
  } catch(e) {
    console.error('Error:', e.message);
  }
})