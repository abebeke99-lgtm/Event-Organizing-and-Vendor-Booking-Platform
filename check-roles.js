const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full' });

async function check() {
  // Check roles table
  const roles = await pool.query('SELECT * FROM roles LIMIT 5');
  console.log('roles:', roles.rows);
  
  // Check user_roles
  const ur = await pool.query('SELECT * FROM user_roles LIMIT 5');
  console.log('user_roles:', ur.rows);
  
  // Check users columns
  console.log('\nUsers columns:');
  const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position");
  console.log(cols.rows.map(r => r.column_name));
  
  pool.end();
}

check().catch(e => console.error(e));