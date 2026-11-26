const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full' });

async function checkDatabase() {
  // Check platform_settings vs system_settings
  console.log('=== platform_settings ===');
  try {
    const ps = await pool.query('SELECT * FROM platform_settings LIMIT 1');
    console.log('exists, rows:', ps.rows.length, ps.rows[0]);
  } catch(e) {
    console.log('error:', e.message);
  }
  
  console.log('=== system_settings ===');
  try {
    const ss = await pool.query('SELECT * FROM system_settings LIMIT 5');
    console.log('exists, rows:', ss.rows.length);
    if (ss.rows.length > 0) console.log('first row:', ss.rows[0]);
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check users columns
  console.log('=== users columns ===');
  try {
    const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position");
    console.log('columns:', cols.rows.map(r => r.column_name));
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check users data
  try {
    const users = await pool.query('SELECT id, email FROM users LIMIT 3');
    console.log('users data:', users.rows);
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check hero_slides columns
  console.log('=== hero_slides columns ===');
  try {
    const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='hero_slides' ORDER BY ordinal_position");
    console.log('columns:', cols.rows.map(r => r.column_name));
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check hero_slides data
  try {
    const slides = await pool.query('SELECT * FROM hero_slides LIMIT 3');
    console.log('hero_slides data:', slides.rows);
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check posts columns
  console.log('=== posts columns ===');
  try {
    const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='posts' ORDER BY ordinal_position");
    console.log('columns:', cols.rows.map(r => r.column_name));
  } catch(e) {
    console.log('error:', e.message);
  }
  
  // Check system_settings columns
  console.log('=== system_settings columns ===');
  try {
    const cols = await pool.query("SELECT column_name FROM information_schema.columns WHERE table_name='system_settings' ORDER BY ordinal_position");
    console.log('columns:', cols.rows.map(r => r.column_name));
  } catch(e) {
    console.log('error:', e.message);
  }
  
  pool.end();
}

checkDatabase().catch(e => console.error('Database check failed:', e));