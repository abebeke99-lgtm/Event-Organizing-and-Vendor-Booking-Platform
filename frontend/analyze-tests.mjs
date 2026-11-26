import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDirectory = dirname(fileURLToPath(import.meta.url));
const testDirectory = join(frontendDirectory, 'test');
const testFiles = [];

const { readdir } = await import('node:fs/promises');
const entries = await readdir(testDirectory, { withFileTypes: true });
for (const entry of entries) {
  if (entry.isFile() && entry.name.endsWith('.test.js')) {
    testFiles.push(join(testDirectory, entry.name));
  }
}
testFiles.sort();

let totalPassed = 0;
let totalFailed = 0;
let totalSuites = 0;
const failedTests = [];

for (const testFile of testFiles) {
  const result = spawnSync(process.execPath, ['--test', testFile], {
    cwd: frontendDirectory,
    stdio: 'pipe',
  });

  let output = '';
  if (result.stdout) output += result.stdout.toString();
  if (result.stderr) output += result.stderr.toString();

  // Parse TAP format: "ok N - description" or "not ok N - description"
  const passMatches = output.match(/ok \d+/g) || [];
  const failMatches = output.match(/not ok \d+/g) || [];
  
  const passed = passMatches.length;
  const failed = failMatches.length;
  
  // Parse "# tests N" and "# suites N" from output
  const testsMatch = output.match(/# tests (\d+)/);
  const suitesMatch = output.match(/# suites (\d+)/);
  
  const testCount = testsMatch ? parseInt(testsMatch[1]) : 0;
  const suiteCount = suitesMatch ? parseInt(suitesMatch[1]) : 0;
  
  totalPassed += passed;
  totalFailed += failed;
  totalSuites += suiteCount;
  
  if (failed > 0 || suiteCount === 0) {
    failedTests.push({
      file: testFile,
      passed: passed,
      failed: failed,
      suites: suiteCount,
      testCount: testCount,
    });
  }
  
  console.log(`=== ${testFile.split('/').pop()} ===`);
  console.log(`Passed: ${passed}, Failed: ${failed}, Suites: ${suiteCount}, Tests: ${testCount}`);
}

console.log('\n=== SUMMARY ===');
console.log(`Total passed: ${totalPassed}`);
console.log(`Total failed: ${totalFailed}`);
console.log(`Total suites: ${totalSuites}`);
console.log(`\nFailed test files: ${failedTests.length}`);
for (const ft of failedTests) {
  console.log(`  - ${ft.file}: ${ft.passed} passed, ${ft.failed} failed, ${ft.suites} suites, ${ft.testCount} tests`);
}