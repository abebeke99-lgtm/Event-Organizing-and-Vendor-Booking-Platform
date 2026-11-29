import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

const root = process.cwd();
dotenv.config({ path: path.join(root, 'backend', '.env') });
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: true }, max: 2 });
const q = async (sql) => (await pool.query(sql)).rows;
const files = fs.readdirSync(path.join(root, 'backend', 'postgres', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const applied = (await q('SELECT migration_name FROM schema_migrations ORDER BY 1')).map((r) => r.migration_name);
console.log('migration files:', files.length, 'applied:', applied.length);
console.log('UNAPPLIED:', files.filter((f) => !applied.includes(f)).join(', ') || 'none');
console.log('roles:', JSON.stringify(await q("SELECT r.name, r.main_role, count(DISTINCT p.permission_key)::int AS permissions, (SELECT count(*)::int FROM user_roles ur WHERE ur.role_id=r.id) AS members FROM roles r LEFT JOIN role_permissions rp ON rp.role_id=r.id LEFT JOIN permissions p ON p.id=rp.permission_id GROUP BY r.id ORDER BY r.name")));
console.log('provider extra:', JSON.stringify(await q("SELECT p.permission_key FROM roles r JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id WHERE LOWER(TRIM(r.name))='provider' AND p.permission_key IN ('favorites.manage_own','profile.view','profile.edit') ORDER BY 1")));
console.log('counts:', JSON.stringify(await q("SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM user_sessions) AS sessions, (SELECT count(*)::int FROM events) AS events, (SELECT count(*)::int FROM bookings) AS bookings, (SELECT count(*)::int FROM services) AS services")));
const orphaned = await q(`SELECT count(*)::int AS n FROM (
 SELECT 1 FROM events e LEFT JOIN users u ON u.id=e.organizer_id WHERE e.organizer_id IS NOT NULL AND u.id IS NULL
 UNION ALL SELECT 1 FROM bookings b LEFT JOIN events e ON e.id=b.event_id WHERE b.event_id IS NOT NULL AND e.id IS NULL
 UNION ALL SELECT 1 FROM user_roles ur LEFT JOIN users u ON u.id=ur.user_id WHERE u.id IS NULL
 UNION ALL SELECT 1 FROM user_roles ur LEFT JOIN roles r ON r.id=ur.role_id WHERE r.id IS NULL
) o`);
console.log('orphaned core rows:', orphaned[0].n);
await pool.end();
