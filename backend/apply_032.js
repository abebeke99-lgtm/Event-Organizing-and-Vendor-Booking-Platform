import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    await pool.query('BEGIN');
    const r1 = await pool.query(
      `UPDATE users SET phone = CASE WHEN normalized.phone ~ '^09[0-9]{8}\$' THEN '+251' || SUBSTRING(normalized.phone FROM 2) WHEN normalized.phone ~ '^2519[0-9]{8}\$' THEN '+' || normalized.phone ELSE users.phone END FROM (SELECT id, regexp_replace(phone, '[^0-9+]', '', 'g') AS phone FROM users WHERE phone IS NOT NULL AND BTRIM(phone) <> '') AS normalized WHERE users.id = normalized.id`
    );
    console.log('Update result:', r1.rowCount, 'rows updated');
    const r2 = await pool.query('COMMIT');
    console.log('Commit result: OK');
    const r3 = await pool.query("SELECT id, phone FROM users WHERE phone IS NOT NULL AND BTRIM(phone) <> ''");
    console.log('Users with phones after:', JSON.stringify(r3.rows));
    const r4 = await pool.query(
      "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone ON users (phone) WHERE phone IS NOT NULL AND BTRIM(phone) <> ''"
    );
    console.log('Index result: OK');
  } catch(e) {
    await pool.query('ROLLBACK');
    console.error('Error:', e.message);
  }
})