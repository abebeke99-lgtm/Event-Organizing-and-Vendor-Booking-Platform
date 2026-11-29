import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    // Check what the identity integrity query returns for has_unique_phone
    const t = await pool.query(
      `SELECT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public' AND tablename = 'users'
          AND indexname = 'uq_users_phone'
          AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
      ) AS has_unique_phone`
    );
    console.log('has_unique_phone:', t.rows);
    
    // Also check the nullability
    const nt = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'digital_id'");
    console.log('digital_id nullable:', nt.rows);
    
    const ft = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'fid_number'");
    console.log('fid_number nullable:', ft.rows);
    
    const ut = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'username'");
    console.log('username nullable:', ut.rows);
    
    const tt = await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'terms_accepted_at'");
    console.log('terms_accepted_at nullable:', tt.rows);
  } catch(e) {
    console.error('Error:', e.message);
  }
})