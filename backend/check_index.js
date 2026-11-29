import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_users_phone'");
    console.log('uq_users_phone index:', t.rows);
    const t2 = await pool.query("SELECT * FROM information_schema.table_constraints WHERE table_name = 'users' AND constraint_type = 'UNIQUE'");
    console.log('Unique constraints:', JSON.stringify(t2.rows));
  } catch(e) {
    console.error('Error:', e.message);
  }
})