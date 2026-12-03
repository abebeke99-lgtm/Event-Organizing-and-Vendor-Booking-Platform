import { pool } from './backend/src/db.js';

async function main() {
  try {
    const [rows] = await pool.query('SELECT id, email, role FROM users WHERE email = ?', ['ADMIN@EVENTHUB.TEST']);
    console.log('Admin user:', rows);
    
    const [customerRows] = await pool.query('SELECT id, email, role FROM users WHERE role = ?', ['customer']);
    console.log('Customer users:', customerRows.slice(0, 5));
    
    const [providerRows] = await pool.query('SELECT id, email, role FROM users WHERE role = ?', ['provider']);
    console.log('Provider users:', providerRows.slice(0, 5));
  } catch (err) {
    console.error('Database error:', err);
  }
}

main();