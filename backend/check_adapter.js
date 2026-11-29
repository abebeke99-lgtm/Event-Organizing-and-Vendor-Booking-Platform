import('./src/db.js').then(async mod => {
  const {pool, databaseDialect} = mod;
  try {
    // Check what the runtimeAdapter returns
    const runtimeAdapter = pool; // In this setup, pool IS the runtimeAdapter
    const t = await runtimeAdapter.query('SELECT migration_name FROM schema_migrations ORDER BY migration_name');
    console.log('runtimeAdapter query result:', t.rows.map(r => r.migration_name));
    
    // Check the identity integrity the same way the check script does
    const it = await runtimeAdapter.query(
      `SELECT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'users'
          AND indexname = 'uq_users_phone'
          AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
      ) AS has_unique_phone`
    );
    console.log('identity integrity has_unique_phone:', it.rows[0].has_unique_phone);
    
    // Check phoneMigrationApplied
    const pmApplied = t.rows.some((row) => row.migration_name === '032_unique_user_phone.sql');
    console.log('phoneMigrationApplied:', pmApplied);
    console.log('Full condition:', !pmApplied || !it.rows[0].has_unique_phone);
  } catch(e) {
    console.error('Error:', e.message);
  }
})