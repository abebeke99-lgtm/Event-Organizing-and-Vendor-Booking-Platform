const { Pool } = require('pg');
const { getDatabaseConnectionString } = require('./scripts/database/localPostgresConnection.cjs');
const pool = new Pool({ connectionString: getDatabaseConnectionString() });

pool.query(
  'SELECT column_name, data_type FROM information_schema.columns WHERE table_name = \'vendor_profiles\' ORDER BY ordinal_position',
  function(err, res) {
    if (err) { console.error('Query error:', err); pool.end(); return; }
    console.log('vendor_profiles columns:');
    res.rows.forEach(r => console.log(' -', r.column_name, '(', r.data_type, ')'));
    pool.end();
  }
);
