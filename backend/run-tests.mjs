import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDirectory = dirname(fileURLToImport.meta.url);
const testDirectory = join(backendDirectory, 'test');
const testFiles = [];
// Read test files
const { readdir } = await import('node:fs/promises');
const entries = await readdir(testDirectory, { withFileTypes: true });
for (const entry of entries) {
  if (entry.isFile() && entry.name.endsWith('.test.js')) {
    testFiles.push(join(testDirectory, entry.name));
  }
}
testFiles.sort();

console.log(`Running ${testFiles.length} test files...`);

const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...testFiles], {
  cwd: backendDirectory,
  stdio: 'pipe',
});

if (result.stdout) {
  console.log('STDOUT:', result.stdout.toString().slice(-2000));
}
if (result.stderr) {
  console.log('STDERR:', result.stderr.toString().slice(-2000));
}

console.log(`Exit code: ${result.status}`);

if (result.error) {
  console.error('Error:', result.error);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 0;
}