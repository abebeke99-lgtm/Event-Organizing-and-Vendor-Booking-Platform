import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    // Check what appliedMigrations query returns
    const t = await pool.query('SELECT migration_name FROM schema_migrations ORDER BY migration_name');
    console.log('Applied migrations from direct query:', t.rows.map(r => r.migration_name));
    
    // Now check with the normalizeDatabaseAdapter (which is what the check script uses)
    // The check script uses: database.runtimeAdapter.query(...)
    // Let me check what the pool.query returns vs what the adapter returns
    
    // Check phoneMigrationApplied
    const phoneMigrationApplied = t.rows.some((row) => row.migration_name === '032_unique_user_phone.sql');
    console.log('phoneMigrationApplied:', phoneMigrationApplied);
    
    // Check identity integrity
    const idT = await pool.query(
      `SELECT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'users'
          AND indexname = 'uq_users_phone'
          AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
      ) AS has_unique_phone`
    );
    console.log('identityIntegrity.has_unique_phone:', idT.rows[0].has_unique_phone);
    
    // The full condition
    const condition = !phoneMigrationApplied || !idT.rows[0].has_unique_phone;
    console.log('Full condition (!phoneMigrationApplied || !has_unique_phone):', condition);
  } catch(e) {
    console.error('Error:', e.message);
  }
})