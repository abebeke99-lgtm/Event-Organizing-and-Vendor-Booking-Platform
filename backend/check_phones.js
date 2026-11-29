import('./src/db.js').then(async mod => {
  const {pool} = mod;
  console.log('Pool type:', typeof pool);
  try {
    const t = await pool.query('SELECT id, phone FROM users WHERE id IN (3351, 3634, 3675, 3832, 3843, 3844)');
    console.log('Query result:', t.rows);
    t.rows.forEach(r => console.log('ID:', r.id, 'Phone:', r.phone));
  } catch(e) {
    console.error('Error:', e.message);
    console.error('Stack:', e.stack);
  }
})