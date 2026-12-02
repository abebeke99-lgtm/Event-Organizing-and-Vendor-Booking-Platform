import 'dotenv/config';
import { getPostgresRuntimePool } from '../../backend/src/postgresPool.js';

const pool = getPostgresRuntimePool();

pool.connect().then(client => {
  try {
    // Step 1: Check user 1979 current roles
    pool.query('SELECT user_id, role_id FROM user_roles WHERE user_id = 1979', [], (err, res) => {
      if (err) console.log('ERROR query1:', err.message); else console.log('User 1979 current roles:', res.rows);

      // Step 2: Delete user 1979's assignment to event-admin (413)
      pool.query('DELETE FROM user_roles WHERE user_id = 1979 AND role_id = 413', [], (err2, res2) => {
        if (err2) console.log('ERROR delete:', err2.message); else console.log('Deleted', res2.rowCount, 'rows');

        // Step 3: Assign user 1979 to Admin role (1)
        pool.query('INSERT INTO user_roles (user_id, role_id) VALUES (1979, 1)', [], (err3, res3) => {
          if (err3) console.log('ERROR insert:', err3.message); else console.log('Inserted', res3.rowCount, 'row');

          // Step 4: Show all roles with main_role
          pool.query('SELECT r.id, r.name, r.is_admin, r.is_active, r.main_role, r.is_super_admin FROM roles r ORDER BY r.name', [], (err4, res4) => {
            if (err4) console.log('ERROR roles:', err4.message); else {
              console.log('\nAll roles:');
              res4.rows.forEach(r => console.log(' ', r.id, r.name, 'admin:', r.is_admin, 'active:', r.is_active, 'main_role:', r.main_role, 'super_admin:', r.is_super_admin));
            }

            // Step 5: Count users per role
            pool.query("SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.is_admin = TRUE AND r.is_active = TRUE", [], (err5, res5) => {
              if (err5) console.log('ERROR admin count:', err5.message); else console.log('\nAdmin users:', res5.rows[0].total);

              pool.query("SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.main_role = 'provider' AND r.is_active = TRUE", [], (err6, res6) => {
                if (err6) console.log('ERROR provider count:', err6.message); else console.log('Provider users:', res6.rows[0].total);

                pool.query("SELECT COUNT(DISTINCT u.id) AS total FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.main_role = 'customer' AND r.is_active = TRUE", [], (err7, res7) => {
                  if (err7) console.log('ERROR customer count:', err7.message); else console.log('Customer users:', res7.rows[0].total);
                  client.release();
                });
              });
            });
          });
        });
      });
    });
  } catch (err) {
    console.error('ERROR:', err.message);
    try { pool.end(); } catch(e) {}
  }
}).catch(err => {
  console.error('ERROR connecting:', err.message);
});