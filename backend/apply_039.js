import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    // Migration 039: Safe super admin bootstrap
    const r1 = await pool.query(
      `UPDATE roles SET is_super_admin = FALSE WHERE is_admin = TRUE AND LOWER(name) IN ('admin', 'administrator') AND is_super_admin = TRUE`
    );
    console.log('Update 1 result:', r1.rowCount, 'rows updated');
    
    const r2 = await pool.query(`
      DO \$\$
      DECLARE
        existing_super_admin_id BIGINT;
        named_super_admin_id BIGINT;
        named_super_admin_is_admin BOOLEAN;
      BEGIN
        SELECT id INTO existing_super_admin_id FROM roles WHERE is_super_admin = TRUE ORDER BY id LIMIT 1;
        
        IF existing_super_admin_id IS NULL THEN
          SELECT id, is_admin INTO named_super_admin_id, named_super_admin_is_admin FROM roles WHERE LOWER(name) = 'super administrator' ORDER BY id LIMIT 1 FOR UPDATE;
          
          IF named_super_admin_id IS NOT NULL THEN
            IF NOT named_super_admin_is_admin THEN
              RAISE EXCEPTION 'The Super Administrator role name is already assigned to a non-admin role.';
            END IF;
            IF EXISTS (SELECT 1 FROM user_roles WHERE role_id = named_super_admin_id) THEN
              RAISE EXCEPTION 'The unprivileged Super Administrator role already has members; manual review is required.';
            END IF;
            UPDATE roles SET is_super_admin = TRUE WHERE id = named_super_admin_id;
          ELSE
            INSERT INTO roles (name, description, is_admin, is_active, is_super_admin) VALUES ('Super Administrator', 'Dedicated platform super-administrator role', TRUE, TRUE, TRUE);
          END IF;
        ELSE
          UPDATE roles SET is_admin = TRUE WHERE id = existing_super_admin_id AND is_admin = FALSE;
        END IF;
      END \$\$;
    `);
    console.log('Bootstrap result: OK');
    
    const r3 = await pool.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_single_super_admin ON roles (is_super_admin) WHERE is_super_admin = TRUE`
    );
    console.log('Index recreate result: OK');
    
    const r4 = await pool.query(
      `INSERT INTO permissions (permission_key, description)
       SELECT permission_key, INITCAP(REPLACE(permission_key, '.', ' '))
       FROM (VALUES
         ('dashboard.analytics'),
         ('dashboard.reports'),
         ('users.activate'),
         ('users.deactivate'),
         ('users.suspend'),
         ('users.restore'),
         ('users.assign_role'),
         ('users.manage_permissions'),
         ('users.manage'),
         ('users.lock'),
         ('roles.activate'),
         ('roles.deactivate'),
         ('roles.assign_permissions'),
         ('roles.view_history'),
         ('roles.permissions.manage'),
         ('permissions.view'),
         ('permissions.create'),
         ('permissions.edit'),
         ('permissions.delete'),
         ('permissions.assign'),
         ('permissions.revoke'),
         ('events.publish'),
         ('events.unpublish'),
         ('events.reject'),
         ('events.manage_all'),
         ('vendors.verify'),
         ('vendors.reject'),
         ('vendors.manage'),
         ('vendors.suspend'),
         ('vendors.restore'),
         ('services.view'),
         ('services.create'),
         ('services.edit'),
         ('services.delete'),
         ('services.approve'),
         ('services.reject'),
         ('services.publish'),
         ('services.manage_own'),
         ('bookings.cancel'),
         ('bookings.reject'),
         ('bookings.manage_status'),
         ('bookings.view_all'),
         ('bookings.moderate'),
         ('quotations.view'),
         ('quotations.create'),
         ('quotations.edit'),
         ('quotations.approve'),
         ('quotations.reject'),
         ('quotations.manage'),
         ('payments.process'),
         ('payments.manage'),
         ('payments.approve'),
         ('payments.refund'),
         ('payments.reports'),
         ('payments.create'),
         ('payments.edit'),
         ('payments.delete'),
         ('categories.view'),
         ('categories.create'),
         ('categories.edit'),
         ('categories.delete'),
         ('content.view'),
         ('content.create'),
         ('content.edit'),
         ('content.delete'),
         ('content.publish'),
         ('content.manage'),
         ('messages.view'),
         ('messages.send'),
         ('messages.delete'),
         ('reviews.view'),
         ('reviews.create'),
         ('reviews.edit'),
         ('reviews.delete'),
         ('reviews.moderate'),
         ('reports.generate'),
         ('settings.manage'),
         ('system.manage'),
         ('system.security'),
         ('system.settings.manage'),
         ('system.modules.manage'),
         ('system.security.manage'),
         ('audit_logs.export'),
         ('contact.manage'),
         ('complaints.manage')
       ) AS required_permissions(permission_key)
       ON CONFLICT (permission_key) DO NOTHING`
    );
    console.log('Permission seed 2 result:', r4.rowCount, 'rows inserted');
    
    const r5 = await pool.query("SELECT id, name, is_admin, is_active, is_super_admin FROM roles WHERE is_super_admin = TRUE OR (is_admin = TRUE AND LOWER(name) IN ('admin', 'administrator'))");
    console.log('Roles with super_admin or admin:', JSON.stringify(r5.rows));
  } catch(e) {
    console.error('Error:', e.message);
  }
})