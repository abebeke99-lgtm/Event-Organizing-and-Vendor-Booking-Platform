import { spawn, spawnSync } from 'node:child_process';
import { createHash, createCipheriv, randomBytes, randomUUID } from 'node:crypto';
import { readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function detectBackupCapability(environment = process.env) {
  const neonNames = ['NEON_API_KEY', 'NEON_PROJECT_ID', 'NEON_SOURCE_BRANCH_ID'];
  const neonMissing = neonNames.filter((name) => !String(environment[name] || '').trim());
  if (!neonMissing.length) {
    return { available: true, method: 'neon_branch', missing: [], message: 'Backups are available (method: Neon branch snapshot)' };
  }

  const r2Names = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME'];
  const dumpNames = ['BACKUP_ENCRYPTION_KEY'];
  const r2Missing = r2Names.filter((name) => !String(environment[name] || '').trim());
  const dumpMissing = dumpNames.filter((name) => !String(environment[name] || '').trim());
  const missing = [...r2Missing, ...dumpMissing];
  const pgDump = spawnSync('pg_dump', ['--version'], { shell: false, windowsHide: true, timeout: 5000 });
  const pgRestore = spawnSync('pg_restore', ['--list', '--help'], { shell: false, windowsHide: true, timeout: 5000 });
  if (!missing.length && pgDump.status === 0 && pgRestore.status === 0) {
    return { available: true, method: 'encrypted_pg_dump', missing: [], message: 'Backups are available (method: encrypted pg_dump to R2)' };
  }

  const binaryMissing = [];
  if (pgDump.status !== 0) binaryMissing.push('pg_dump binary');
  if (pgRestore.status !== 0) binaryMissing.push('pg_restore binary');
  const exactMissing = neonMissing.length < neonNames.length
    ? [...neonMissing, ...r2Missing, ...dumpMissing, ...binaryMissing]
    : [...r2Missing, ...dumpMissing, ...binaryMissing];
  return {
    available: false,
    method: null,
    missing: [...new Set(exactMissing)],
    message: `Backups are not available: missing ${[...new Set(exactMissing)].join(', ')}`,
  };
}

export function mapBackupError(error) {
  const code = String(error?.code || error?.name || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  if (/auth|credential|unauthorized|401|403/.test(`${code} ${message}`)) return 'credentials_invalid';
  if (/quota|limit|branch/.test(`${code} ${message}`)) return 'quota_exceeded';
  if (/timeout|timed out|abort/.test(`${code} ${message}`)) return 'timeout';
  if (/network|fetch|enotfound|econn|unavailable|socket/.test(`${code} ${message}`)) return 'network_unreachable';
  if (/verify|checksum|pg_restore|integrity/.test(`${code} ${message}`)) return 'verification_failed';
  if (/r2|storage|s3|bucket/.test(`${code} ${message}`)) return 'storage_unavailable';
  return 'verification_failed';
}

function runProcess(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      shell: false,
      windowsHide: true,
      env: { ...process.env, ...(options.env || {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(Object.assign(new Error('Backup process timed out'), { code: 'timeout' }));
    }, options.timeoutMs || 30 * 60 * 1000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(Object.assign(new Error('Backup process failed'), { code: `exit_${code}` }));
    });
  });
}

export async function verifyDumpFile(filePath) {
  const details = await stat(filePath);
  if (!details.size || details.size <= 0) throw new Error('Dump verification failed: file is empty');
  const result = await runProcess('pg_restore', ['--list', filePath], { timeoutMs: 60_000 });
  if (!String(result.stdout).includes(';')) throw new Error('Dump verification failed: invalid dump header');
  return details.size;
}

export async function createEncryptedPgDump({ environment = process.env } = {}) {
  const databaseUrl = environment.DATABASE_URL || environment.DIRECT_URL;
  if (!databaseUrl) throw Object.assign(new Error('DATABASE_URL is missing'), { code: 'credentials_invalid' });
  if (!environment.BACKUP_ENCRYPTION_KEY) throw Object.assign(new Error('BACKUP_ENCRYPTION_KEY is missing'), { code: 'credentials_invalid' });
  const parsed = new URL(databaseUrl);
  const dumpPath = join(tmpdir(), `eventhub-${randomUUID()}.dump`);
  const env = {
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || '5432',
    PGDATABASE: parsed.pathname.replace(/^\//, ''),
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGSSLMODE: parsed.searchParams.get('sslmode') || 'require',
  };
  await runProcess('pg_dump', [
    '--format=custom',
    '--compress=9',
    '--no-owner',
    '--no-privileges',
    '--file',
    dumpPath,
  ], { env, timeoutMs: 30 * 60 * 1000 });
  const size = await verifyDumpFile(dumpPath);
  const plaintext = await readFile(dumpPath);
  const checksum = sha256Buffer(plaintext);
  const key = createHash('sha256').update(environment.BACKUP_ENCRYPTION_KEY).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const encrypted = Buffer.concat([Buffer.from('EHBACKUP1'), iv, authTag, ciphertext]);
  await rm(dumpPath, { force: true });
  return {
    encrypted,
    size,
    checksum,
    keyLabel: 'server-environment',
  };
}

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}
