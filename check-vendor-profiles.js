const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  const { rows } = await pool.query('SELECT id, user_id, business_name FROM vendor_profiles WHERE user_id IS NOT NULL');
  console.log('vendor_profiles with user_id:');
  rows.forEach(r => console.log(`  id:${r.id} | user_id:${r.user_id} | business_name:${r.business_name}`));
  
  // Check if any of the target users are referenced
  const targetUsers = ['admin-fix@eventhub.test', 'bekel@gmail.com', 'bekele@gmail.com', 'customer@example.com', 'vendor@example.com'];
  rows.forEach(r => {
    if (targetUsers.includes(r.user_id || r.business_name || '')) {
      console.log(`  ** ${r.user_id} is referenced by vendor profile ${r.id}: ${r.business_name}`);
    }
  });
  
  pool.end();
}

main().catch(err => console.error('Error:', err));
