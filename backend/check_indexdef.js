import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'users'");
    console.log('All user indexes:', JSON.stringify(t.rows, null, 2));
  } catch(e) {
    console.error('Error:', e.message);
  }
})