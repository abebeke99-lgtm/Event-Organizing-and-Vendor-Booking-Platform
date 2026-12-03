const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Generate new password hashes and update the three test users
  const passwordUpdates = [
    { email: 'admin-fix@eventhub.test', password: 'AdminDemo12' },
    { email: 'customer@example.com', password: 'CustomerDemo12' },
    { email: 'vendor@example.com', password: 'Provider12Ab' }
  ];
  
  for (const upd of passwordUpdates) {
    const hash = await bcrypt.hash(upd.password, 12);
    await pool.query(
      "UPDATE users SET password_hash = \$1 WHERE email = \$2",
      [hash, upd.email]
    );
    console.log('Updated', upd.email, 'with new hash');
  }
  
  // Verify the updates
  for (const upd of passwordUpdates) {
    const { rows } = await pool.query(
      "SELECT password_hash FROM users WHERE email = \$1",
      [upd.email]
    );
    const match = await bcrypt.compare(upd.password, rows[0].password_hash);
    console.log(upd.email, ': bcrypt.compare("' + upd.password + '", hash):', match);
  }
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
