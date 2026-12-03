const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  // Check password hashes for the three test users and compare with expected passwords
  const testUsers = [
    { email: 'admin-fix@eventhub.test', expectedPassword: 'AdminDemo12', role: 'Admin' },
    { email: 'customer@example.com', expectedPassword: 'CustomerDemo12', role: 'Customer' },
    { email: 'vendor@example.com', expectedPassword: 'Provider12Ab', role: 'Provider' }
  ];
  
  for (const user of testUsers) {
    const { rows } = await pool.query(
      "SELECT password_hash, id FROM users WHERE email = \$1",
      [user.email]
    );
    if (rows.length === 0) {
      console.log(user.email, ': user not found');
      continue;
    }
    const pwHash = rows[0].password_hash;
    const match = await bcrypt.compare(user.expectedPassword, pwHash);
    console.log(user.email, '(' + user.role + '):');
    console.log('  password_hash:', pwHash ? pwHash.substring(0, 30) + '...' : 'NULL');
    console.log('  bcrypt.compare("' + user.expectedPassword + '", hash):', match);
  }
  
  await pool.end();
}

main().catch(err => console.error('Error:', err));
