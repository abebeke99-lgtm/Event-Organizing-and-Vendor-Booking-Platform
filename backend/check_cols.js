import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query('SELECT column_name, data_type FROM information_schema.columns WHERE table_name = \'schema_migrations\' ORDER BY ordinal_position');
    console.log('schema_migrations columns:', JSON.stringify(t.rows));
  } catch(e) {
    console.error('Error:', e.message);
  }
})