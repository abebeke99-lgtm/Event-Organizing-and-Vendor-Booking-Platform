const { Pool } = require('pg');
const { getDatabaseConnectionString } = require('./scripts/database/localPostgresConnection.cjs');
const pool = new Pool({
  connectionString: getDatabaseConnectionString()
});

async function main() {
  // Check the vendor_profiles table structure
  const { rows } = await pool.query(`
    SELECT column_name, data_type, is_nullable 
    FROM information_schema.columns 
    WHERE table_name = 'vendor_profiles' 
    ORDER BY ordinal_position
  `);
  console.log('vendor_profiles columns:');
  rows.forEach(r => console.log(`  ${r.column_name} | ${r.data_type} | nullable: ${r.is_nullable}`));
  
  // Check the foreign key constraint
  const { rows: fk } = await pool.query(`
    SELECT conname, confupdtype, confdeltype 
    FROM pg_constraint 
    WHERE conname = 'vendor_profiles_user_id_fkey'
  `);
  console.log('\nForeign key constraint:', fk);
  
  pool.end();
}

main().catch(err => console.error('Error:', err));
