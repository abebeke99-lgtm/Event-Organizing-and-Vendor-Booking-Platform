const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Get all foreign keys
  const { rows: fks } = await pool.query(`
    SELECT
      tc.table_name AS constraint_table,
      tc.constraint_name,
      kcu.column_name,
      ccu.table_name AS referenced_table,
      ccu.column_name AS referenced_column
    FROM information_schema.table_constraints AS tc
    JOIN information_schema.key_column_usage AS kcu
      ON tc.constraint_name = kcu.constraint_name
    JOIN information_schema.constraint_column_usage AS ccu
      ON tc.constraint_name = ccu.constraint_name
    WHERE tc.table_name IN ('users','bookings','reviews','vendor_profiles','review_history','user_roles','audit_logs','user_sessions','admin_sessions')
    ORDER BY tc.table_name, tc.constraint_name
  `);
  
  console.log('Foreign key constraints:');
  fks.forEach(function(fk) {
    console.log('  ' + fk.constraint_table + '.' + fk.constraint_name + 
      ' -> ' + fk.referenced_table + '.' + fk.referenced_column);
  });
  
  // Count records in each table
  console.log('\nRecord counts:');
  const tables = ['users','bookings','reviews','vendor_profiles','review_history','user_roles','audit_logs','user_sessions','admin_sessions'];
  for (const t of tables) {
    try {
      var { rows: count } = await pool.query('SELECT COUNT(*) AS cnt FROM ' + t);
      console.log('  ' + t + ': ' + count[0].cnt);
    } catch(e) {
      console.log('  ' + t + ': error - ' + e.message.substring(0, 50));
    }
  }
  
  pool.end();
}

main().catch(function(err) { console.error(err); });
