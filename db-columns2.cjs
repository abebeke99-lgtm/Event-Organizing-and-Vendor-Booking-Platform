const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full' });

pool.query(
  'SELECT column_name, data_type FROM information_schema.columns WHERE table_name = \'events\' ORDER BY ordinal_position',
  function(err, res) {
    if (err) { console.error('Query error:', err); pool.end(); return; }
    console.log('\nevents columns:');
    res.rows.forEach(r => console.log(' -', r.column_name, '(', r.data_type, ')'));
    
    pool.query(
      'SELECT column_name, data_type FROM information_schema.columns WHERE table_name = \'bookings\' ORDER BY ordinal_position',
      function(err, res) {
        if (err) { console.error('Query error:', err); pool.end(); return; }
        console.log('\nbookings columns:');
        res.rows.forEach(r => console.log(' -', r.column_name, '(', r.data_type, ')'));
        
        pool.query(
          'SELECT column_name, data_type FROM information_schema.columns WHERE table_name = \'payments\' ORDER BY ordinal_position',
          function(err, res) {
            if (err) { console.error('Query error:', err); pool.end(); return; }
            console.log('\npayments columns:');
            res.rows.forEach(r => console.log(' -', r.column_name, '(', r.data_type, ')'));
            
            pool.end();
          }
        );
      }
    );
  }
);
