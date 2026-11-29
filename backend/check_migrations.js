import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const m = await pool.query('SELECT * FROM schema_migrations ORDER BY version');
    console.log('Migrations:', JSON.stringify(m.rows));
    const t = await pool.query('\dt');
    console.log('Tables:', JSON.stringify(t.rows));
  } catch(e) {
    console.error('Error:', e.message);
  }
})