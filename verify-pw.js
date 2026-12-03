const bcrypt = require('bcryptjs');
const { Pool } = require('pg');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Check admin password hash
  const { rows: users } = await pool.query("SELECT id, email, password_hash FROM users WHERE email = 'admin-fix@eventhub.test'");
  const adminUser = users[0];
  console.log('Admin user:', adminUser.email);
  console.log('Password hash exists:', !!adminUser.password_hash);
  
  if (adminUser.password_hash) {
    const match = await bcrypt.compare('AdminDemo12', adminUser.password_hash);
    console.log('AdminDemo12 matches:', match);
  }
  
  // Check customer password hash
  const { rows: users2 } = await pool.query("SELECT id, email, password_hash FROM users WHERE email = 'customer@example.com'");
  const customerUser = users2[0];
  console.log('Customer user:', customerUser.email);
  console.log('Password hash exists:', !!customerUser.password_hash);
  
  if (customerUser.password_hash) {
    const match = await bcrypt.compare('CustomerDemo12', customerUser.password_hash);
    console.log('CustomerDemo12 matches:', match);
  }
  
  // Check vendor password hash
  const { rows: users3 } = await pool.query("SELECT id, email, password_hash FROM users WHERE email = 'vendor@example.com'");
  const vendorUser = users3[0];
  console.log('Vendor user:', vendorUser.email);
  console.log('Password hash exists:', !!vendorUser.password_hash);
  
  if (vendorUser.password_hash) {
    const match = await bcrypt.compare('Provider12Ab', vendorUser.password_hash);
    console.log('Provider12Ab matches:', match);
  }
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
