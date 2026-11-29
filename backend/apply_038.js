import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    // Migration 038: ALTER TABLE roles ADD COLUMN is_super_admin
    const r1 = await pool.query(
      `ALTER TABLE roles ADD COLUMN IF NOT EXISTS is_super_admin BOOLEAN NOT NULL DEFAULT FALSE`
    );
    console.log('Column add result:', r1);
    const r2 = await pool.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_single_super_admin ON roles (is_super_admin) WHERE is_super_admin = TRUE`
    );
    console.log('Index create result:', r2);
    // Seed permissions from migration 038
    const r3 = await pool.query(
      `INSERT INTO permissions (permission_key, description)
       SELECT module.key || '.' || action.key,
              action.label || ' ' || module.label
       FROM (VALUES
         ('dashboard', 'Dashboard'),
         ('users', 'User Management'),
         ('events', 'Event Management'),
         ('bookings', 'Booking Management'),
         ('vendors', 'Vendor Management'),
         ('payments', 'Payment Management'),
         ('posts', 'Posts & Announcements'),
         ('reports', 'Reports & Analytics'),
         ('notifications', 'Notifications'),
         ('settings', 'System Settings'),
         ('audit_logs', 'Audit Logs'),
         ('contact', 'Contact Management'),
         ('roles', 'Role Management'),
         ('profile', 'Administrator Profile')
       ) AS module(key, label)
       CROSS JOIN (VALUES
         ('view', 'View'),
         ('create', 'Create'),
         ('edit', 'Edit'),
         ('delete', 'Delete'),
         ('approve', 'Approve'),
         ('export', 'Export'),
         ('manage', 'Manage')
       ) AS action(key, label)
       ON CONFLICT (permission_key) DO NOTHING`
    );
    console.log('Permission seed result:', r3.rowCount, 'rows inserted');
    const r5 = await pool.query("SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'roles' AND column_name = 'is_super_admin'");
    console.log('is_super_admin column:', JSON.stringify(r5.rows));
  } catch(e) {
    console.error('Error:', e.message);
  }
})