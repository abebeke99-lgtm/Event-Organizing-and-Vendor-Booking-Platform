export async function up(pool) {
  await pool.execute(
    `ALTER TABLE vendor_profiles ADD COLUMN approval_status VARCHAR(50) DEFAULT 'pending'`
  );
}

export async function down(pool) {
  await pool.execute(
    `ALTER TABLE vendor_profiles DROP COLUMN approval_status`
  );
}
