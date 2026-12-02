const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full' });

pool.query(
  'ALTER TABLE vendor_profiles ADD COLUMN approval_status VARCHAR(50) DEFAULT \'pending\'',
  function(err, res) {
    if (err) { console.error('Error:', err.message); pool.end(); return; }
    console.log('Column added successfully');
    console.log('Result:', JSON.stringify(res));
    pool.end();
  }
);
