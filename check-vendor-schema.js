const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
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
