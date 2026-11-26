const { Pool } = require('pg');
const pool = new Pool({ connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=verify-full' });

async function checkDatabase() {
  const tables = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name");
  console.log('Tables:', tables.rows.map(t => t.table_name));
  
  const requiredTables = ['eventhub_office_location', 'users', 'platform_settings', 'posts', 'hero_slides'];
  for (const t of requiredTables) {
    const exists = tables.rows.some(rt => rt.table_name === t);
    console.log(t + ' exists:', exists);
  }
  
  // Check platform_settings
  try {
    const ps = await pool.query('SELECT * FROM platform_settings LIMIT 1');
    console.log('platform_settings:', ps.rows[0] || 'not found');
  } catch(e) {
    console.log('platform_settings error:', e.message);
  }
  
  // Check users
  try {
    const users = await pool.query('SELECT id, email, role FROM users LIMIT 5');
    console.log('users:', users.rows.length, 'rows');
  } catch(e) {
    console.log('users error:', e.message);
  }
  
  // Check posts
  try {
    const posts = await pool.query("SELECT id, title, status, published_at FROM posts WHERE status = 'published' LIMIT 5");
    console.log('published posts:', posts.rows.length, 'rows');
  } catch(e) {
    console.log('posts error:', e.message);
  }
  
  // Check hero_slides
  try {
    const slides = await pool.query('SELECT id, title, is_published, created_at FROM hero_slides LIMIT 5');
    console.log('hero_slides:', slides.rows.length, 'rows');
  } catch(e) {
    console.log('hero_slides error:', e.message);
  }
  
  pool.end();
}

checkDatabase().catch(e => console.error('Database check failed:', e));