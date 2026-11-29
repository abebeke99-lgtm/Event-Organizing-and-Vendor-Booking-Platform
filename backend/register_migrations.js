import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const now = new Date().toISOString();
    const migrations = ['032_unique_user_phone.sql', '038_dynamic_admin_rbac.sql', '039_safe_super_admin_bootstrap.sql'];
    
    for (const migrationName of migrations) {
      const check = await pool.query(
        'SELECT 1 FROM schema_migrations WHERE migration_name = \$1',
        [migrationName]
      );
      if (check.rows.length === 0) {
        await pool.query(
          'INSERT INTO schema_migrations (migration_name, applied_at) VALUES (\$1, \$2)',
          [migrationName, now]
        );
        console.log('Applied migration record:', migrationName);
      } else {
        console.log('Migration already recorded:', migrationName);
      }
    }
    
    const t = await pool.query('SELECT migration_name FROM schema_migrations ORDER BY migration_name');
    console.log('All applied migrations:', t.rows.map(r => r.migration_name));
  } catch(e) {
    console.error('Error:', e.message);
  }
})