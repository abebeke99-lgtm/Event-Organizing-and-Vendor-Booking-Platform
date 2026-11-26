import './src/lib/environment.js';
import { createPostgresRuntimePool } from './src/postgresPool.js';

const pool = createPostgresRuntimePool();

pool.query('SELECT 1 AS test').then(r => {
  console.log('Query result:', r.rows);
}).catch(e => {
  console.error('Query error:', e.message);
  console.error('Error code:', e.code);
});