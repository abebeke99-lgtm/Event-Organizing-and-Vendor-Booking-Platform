import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { createAuthRateLimiter } from '../middleware/authRateLimit.js';
import { requirePermission } from '../middleware/rbac.js';
import { createEncryptedPgDump, detectBackupCapability, mapBackupError } from '../lib/backupService.js';

const idSchema = z.coerce.number().int().positive();
const createSchema = z.object({ currentPassword: z.string().min(1).max(256) }).strict();
const deleteSchema = z.object({ currentPassword: z.string().min(1).max(256) }).strict();
const downloadSchema = z.object({ currentPassword: z.string().min(1).max(256) }).strict();
const settingsSchema = z.object({
  retentionCount: z.number().int().min(1).max(30),
  dailyScheduleTime: z.string().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/).optional(),
}).strict();

async function hasConfirmedPassword(database, userId, password) {
  const result = await database.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const hash = result.rows[0]?.password_hash;
  return typeof hash === 'string' && await bcrypt.compare(password, hash);
}

async function writeAudit(database, req, action, backupId, details, outcome = 'success') {
  await database.query(
    `INSERT INTO audit_logs
      (actor_id, action, entity_type, entity_id, details, ip_address, user_agent, outcome)
     VALUES ($1, $2, 'backup', $3, $4::jsonb, $5, $6, $7)`,
    [req.admin.id, action, backupId ? String(backupId) : null,
      JSON.stringify(details || {}), req.ip || null, req.get('user-agent') || null, outcome],
  );
}

async function neonCreateBranch(environment) {
  const base = 'https://console.neon.tech/api/v2';
  const headers = { Authorization: `Bearer ${environment.NEON_API_KEY}`, 'Content-Type': 'application/json' };
  const name = `eventhub-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const response = await fetch(`${base}/projects/${encodeURIComponent(environment.NEON_PROJECT_ID)}/branches`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ branch: { name, parent_id: environment.NEON_SOURCE_BRANCH_ID } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Neon branch creation failed with status ${response.status}`);
  const body = await response.json();
  const branch = body?.branch || body;
  if (!branch?.id) throw new Error('Neon branch creation did not return a branch ID');
  return { id: branch.id, name: branch.name || name };
}

async function neonVerifyBranch(environment, branchId) {
  const response = await fetch(
    `https://console.neon.tech/api/v2/projects/${encodeURIComponent(environment.NEON_PROJECT_ID)}/branches/${encodeURIComponent(branchId)}`,
    { headers: { Authorization: `Bearer ${environment.NEON_API_KEY}` }, signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) throw new Error('Neon branch verification failed');
  const body = await response.json();
  const branch = body?.branch || body;
  if (String(branch?.current_state || '').toLowerCase() !== 'ready') throw new Error('Neon branch is not ready');
  return branch;
}

export function createPostgresAdminBackupsRouter({ database, storage, environment = process.env }) {
  const router = Router();
  const permission = 'system.backups.manage';
  const startLimiter = createAuthRateLimiter({
    windowMs: 60 * 60 * 1000,
    limit: 3,
    message: 'Too many backup starts. Try again later.',
  });
  const downloadLimiter = createAuthRateLimiter({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    message: 'Too many backup downloads. Try again later.',
  });

  router.get('/backups/status', requirePermission(permission), async (req, res, next) => {
    try {
      const capability = detectBackupCapability(environment);
      const [lastResult, runningResult, countResult, settingsResult] = await Promise.all([
        database.query(`SELECT * FROM backup_jobs WHERE status = 'verified' ORDER BY started_at DESC LIMIT 1`),
        database.query(`SELECT * FROM backup_jobs WHERE status IN ('queued','running','verifying') ORDER BY started_at ASC LIMIT 1`),
        database.query(`SELECT COUNT(*)::int AS count FROM backup_jobs WHERE status = 'verified'`),
        database.query(`SELECT setting_key, setting_value FROM backup_settings WHERE setting_key IN ('retention_count','daily_schedule_time')`),
      ]);
      const settings = Object.fromEntries(settingsResult.rows.map((row) => [row.setting_key, row.setting_value]));
      res.set('Cache-Control', 'no-store');
      return res.json({
        data: {
          available: capability.available,
          method: capability.method,
          missing: capability.missing,
          statusLine: capability.message,
          lastSuccessfulBackup: lastResult.rows[0] || null,
          runningJob: runningResult.rows[0] || null,
          storedVerifiedBackups: countResult.rows[0]?.count || 0,
          retentionCount: Number(settings.retention_count || 7),
          dailyScheduleTime: settings.daily_schedule_time || '',
          limits: capability.method === 'neon_branch'
            ? { branchPlanLimits: 'Reported by your Neon plan; verify in the Neon console' }
            : { hostScheduling: 'Manual backups only unless a reliable backend scheduler is configured' },
        },
      });
    } catch (error) { return next(error); }
  });

  router.get('/backups', requirePermission(permission), async (req, res, next) => {
    try {
      const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
      const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20));
      const offset = (page - 1) * pageSize;
      const [rows, count] = await Promise.all([
        database.query(`SELECT * FROM backup_jobs ORDER BY started_at DESC LIMIT $1 OFFSET $2`, [pageSize, offset]),
        database.query(`SELECT COUNT(*)::int AS count FROM backup_jobs`),
      ]);
      return res.json({ data: { items: rows.rows, page, pageSize, total: count.rows[0]?.count || 0 } });
    } catch (error) { return next(error); }
  });

  router.post('/backups', startLimiter, requirePermission(permission), async (req, res, next) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup request.' });
    const capability = detectBackupCapability(environment);
    if (!capability.available) return res.status(503).json({ error: capability.message, missing: capability.missing });
    try {
      const running = await database.query(`SELECT * FROM backup_jobs WHERE status IN ('queued','running','verifying') ORDER BY started_at ASC LIMIT 1`);
      if (running.rows[0]) return res.status(409).json({ error: 'A backup job is already running.', data: running.rows[0] });
      if (!await hasConfirmedPassword(database, req.admin.id, parsed.data.currentPassword)) {
        await writeAudit(database, req, 'backup.create.confirmation_failed', null, { method: capability.method }, 'failure');
        return res.status(401).json({ error: 'Password confirmation failed.' });
      }
      const inserted = await database.query(
        `INSERT INTO backup_jobs (method, status, created_by, trigger_type)
         VALUES ($1, 'queued', $2, 'manual') RETURNING *`,
        [capability.method, req.admin.id],
      );
      const job = inserted.rows[0];
      await writeAudit(database, req, 'backup.create', job.id, { method: capability.method });

      setImmediate(async () => {
        try {
          await database.query(`UPDATE backup_jobs SET status='running' WHERE id=$1`, [job.id]);
          let result;
          if (capability.method === 'neon_branch') {
            const branch = await neonCreateBranch(environment);
            await database.query(`UPDATE backup_jobs SET status='verifying' WHERE id=$1`, [job.id]);
            const verified = await neonVerifyBranch(environment, branch.id);
            result = { sizeBytes: null, checksum: null, reference: `neon://${branch.id}` };
            if (String(verified.current_state || '').toLowerCase() !== 'ready') throw new Error('Neon branch verification failed');
          } else {
            const dump = await createEncryptedPgDump({ environment });
            if (!storage) throw Object.assign(new Error('R2 storage unavailable'), { code: 'storage_unavailable' });
            const key = `backups/${new Date().toISOString().replace(/[:.]/g, '-')}-${job.id}.dump.enc`;
            await storage.putObject({
              key,
              body: dump.encrypted,
              contentType: 'application/octet-stream',
            });
            result = { sizeBytes: dump.size, checksum: dump.checksum, reference: key };
          }
          await database.query(
            `UPDATE backup_jobs SET status='verified', finished_at=CURRENT_TIMESTAMP, size_bytes=$1,
             checksum_sha256=$2, storage_reference=$3, verified_at=CURRENT_TIMESTAMP WHERE id=$4`,
            [result.sizeBytes, result.checksum, result.reference, job.id],
          );
        } catch (error) {
          await database.query(
            `UPDATE backup_jobs SET status='failed', finished_at=CURRENT_TIMESTAMP, error_category=$1,
             error_message_safe=$2 WHERE id=$3`,
            [mapBackupError(error), 'Backup could not be completed safely.', job.id],
          ).catch(() => {});
        }
      });
      return res.status(202).json({ data: { id: job.id, status: 'queued' } });
    } catch (error) { return next(error); }
  });

  router.get('/backups/:id', requirePermission(permission), async (req, res, next) => {
    const parsed = idSchema.safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup id.' });
    try {
      const result = await database.query(`SELECT * FROM backup_jobs WHERE id=$1`, [parsed.data]);
      if (!result.rows[0]) return res.status(404).json({ error: 'Backup not found.' });
      return res.json({ data: result.rows[0] });
    } catch (error) { return next(error); }
  });

  router.post('/backups/:id/verify', requirePermission(permission), async (req, res, next) => {
    const parsed = idSchema.safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup id.' });
    try {
      const result = await database.query(`SELECT * FROM backup_jobs WHERE id=$1`, [parsed.data]);
      if (!result.rows[0]) return res.status(404).json({ error: 'Backup not found.' });
      await writeAudit(database, req, 'backup.verify', parsed.data, { method: result.rows[0].method });
      return res.json({ data: { id: parsed.data, status: result.rows[0].status } });
    } catch (error) { return next(error); }
  });

  router.delete('/backups/:id', requirePermission(permission), async (req, res, next) => {
    const parsed = idSchema.safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup id.' });
    const password = deleteSchema.safeParse(req.body);
    if (!password.success) return res.status(400).json({ error: 'Current password is required.' });
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, password.data.currentPassword)) {
        await writeAudit(database, req, 'backup.delete.confirmation_failed', parsed.data, {}, 'failure');
        return res.status(401).json({ error: 'Password confirmation failed.' });
      }
      const result = await database.query(`SELECT * FROM backup_jobs WHERE id=$1`, [parsed.data]);
      if (!result.rows[0]) return res.status(404).json({ error: 'Backup not found.' });
      const latest = await database.query(`SELECT id FROM backup_jobs WHERE status='verified' ORDER BY started_at DESC LIMIT 1`);
      if (String(latest.rows[0]?.id) === String(parsed.data)) return res.status(409).json({ error: 'The most recent verified backup cannot be deleted.' });
      await database.query(`DELETE FROM backup_jobs WHERE id=$1`, [parsed.data]);
      await writeAudit(database, req, 'backup.delete', parsed.data, { method: result.rows[0].method });
      return res.status(204).end();
    } catch (error) { return next(error); }
  });

  router.get('/backups/:id/download-url', downloadLimiter, requirePermission(permission), async (req, res, next) => {
    const parsed = idSchema.safeParse(req.params.id);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup id.' });
    const password = downloadSchema.safeParse(req.query);
    if (!password.success) return res.status(400).json({ error: 'Current password is required.' });
    if (detectBackupCapability(environment).method !== 'encrypted_pg_dump') {
      return res.status(409).json({ error: 'Download URLs are not available for Neon branch snapshots.' });
    }
    try {
      if (!await hasConfirmedPassword(database, req.admin.id, password.data.currentPassword)) {
        await writeAudit(database, req, 'backup.download.confirmation_failed', parsed.data, {}, 'failure');
        return res.status(401).json({ error: 'Password confirmation failed.' });
      }
      const result = await database.query(`SELECT * FROM backup_jobs WHERE id=$1 AND status='verified'`, [parsed.data]);
      if (!result.rows[0]?.storage_reference) return res.status(404).json({ error: 'Verified backup file not found.' });
      const url = await storage.getReadUrl({ key: result.rows[0].storage_reference, expiresIn: 300 });
      await writeAudit(database, req, 'backup.download_url', parsed.data, { method: 'encrypted_pg_dump' });
      return res.json({ data: { url, expiresIn: 300 } });
    } catch (error) { return next(error); }
  });

  router.put('/backups/settings', requirePermission(permission), async (req, res, next) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid backup settings.' });
    try {
      await database.inTransaction(async (transaction) => {
        await transaction.query(
          `INSERT INTO backup_settings (setting_key, setting_value, updated_by)
           VALUES ('retention_count',$1,$2)
           ON CONFLICT (setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,
           updated_by=EXCLUDED.updated_by, updated_at=CURRENT_TIMESTAMP, version=backup_settings.version+1`,
          [String(parsed.data.retentionCount), req.admin.id],
        );
        await transaction.query(
          `INSERT INTO backup_settings (setting_key, setting_value, updated_by)
           VALUES ('daily_schedule_time',$1,$2)
           ON CONFLICT (setting_key) DO UPDATE SET setting_value=EXCLUDED.setting_value,
           updated_by=EXCLUDED.updated_by, updated_at=CURRENT_TIMESTAMP, version=backup_settings.version+1`,
          [parsed.data.dailyScheduleTime || '', req.admin.id],
        );
        await writeAudit(transaction, req, 'backup.settings.changed', null, {
          retentionCount: parsed.data.retentionCount,
          dailyScheduleTime: parsed.data.dailyScheduleTime || '',
        });
      });
      return res.json({ data: parsed.data });
    } catch (error) { return next(error); }
  });

  return router;
}
