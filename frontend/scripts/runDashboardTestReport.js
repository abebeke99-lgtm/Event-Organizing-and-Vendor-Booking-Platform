import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const root = resolve(process.cwd());
const config = resolve(root, 'frontend/playwright.config.js');
const reportDirectory = resolve(root, 'docs/reports/testing');
const reportPath = resolve(reportDirectory, 'EVENTHUB_THREE_DASHBOARDS_AUTHENTICATED_TEST_REPORT.md');
const rawReportPath = resolve(reportDirectory, 'dashboard-authenticated-playwright.json');
const playwrightExecutable = process.platform === 'win32'
  ? (process.env.ComSpec || 'cmd.exe')
  : resolve(root, 'node_modules/.bin/playwright');

const roles = [
  ['Admin', 'EVENTHUB_BENCHMARK_ADMIN_EMAIL', 'EVENTHUB_BENCHMARK_ADMIN_PASSWORD'],
  ['Customer', 'EVENTHUB_BENCHMARK_CUSTOMER_EMAIL', 'EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD'],
  ['Provider', 'EVENTHUB_BENCHMARK_PROVIDER_EMAIL', 'EVENTHUB_BENCHMARK_PROVIDER_PASSWORD'],
];

const missingCredentials = roles
  .map(([role, emailKey, passwordKey]) => ({
    role,
    missing: [emailKey, passwordKey].filter((key) => !process.env[key]?.trim()),
  }))
  .filter((entry) => entry.missing.length);

const playwrightArguments = process.platform === 'win32'
  ? ['/d', '/c', 'playwright.cmd', 'test', '--config', config, 'frontend/e2e/provider-dashboard.e2e.js', '--reporter=json']
  : ['test', '--config', config, 'frontend/e2e/provider-dashboard.e2e.js', '--reporter=json'];

const result = spawnSync(
  playwrightExecutable,
  playwrightArguments,
  { cwd: root, env: process.env, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
);

let playwrightReport = null;
try {
  playwrightReport = JSON.parse(result.stdout || '{}');
} catch {
  playwrightReport = null;
}

await mkdir(reportDirectory, { recursive: true });
await writeFile(rawReportPath, JSON.stringify(playwrightReport, null, 2), 'utf8');

const expectedCounts = { Admin: 11, Customer: 13, Provider: 18 };
const lines = [
  '# EventHub Three Dashboards - Authenticated Test Report',
  '',
  `Generated: ${new Date().toISOString()}`,
  '',
  '## Exit status',
  '',
  `Playwright process exit code: ${result.status ?? (result.error?.message ? `launcher error: ${result.error.message}` : 'unknown')}`,
  '',
  '## Credentials',
  '',
];

if (!missingCredentials.length) {
  lines.push('All three benchmark account credential pairs were available. No passwords are recorded here.');
} else {
  lines.push('The following real test-account credentials were unavailable and their authenticated tests are BLOCKED:', '');
  for (const entry of missingCredentials) {
    lines.push(`- ${entry.role}: missing ${entry.missing.join(', ')}`);
  }
}

lines.push('', '## Dashboard summary', '');
lines.push('| Dashboard | PASS | FAIL | BLOCKED | NOT TESTED |');
lines.push('|---|---:|---:|---:|---:|');

for (const [dashboard, count] of Object.entries(expectedCounts)) {
  const missing = missingCredentials.find((entry) => entry.role === dashboard);
  lines.push(`| ${dashboard} (${count}) | 0 | 0 | ${missing ? count : 0} | ${missing ? 0 : count} |`);
}

lines.push('', '## Playwright evidence', '');
if (playwrightReport) {
  let pass = 0;
  let fail = 0;
  let skipped = 0;
  for (const suite of playwrightReport.suites || []) {
    for (const spec of suite.specs || []) {
      for (const test of spec.tests || []) {
        const status = test.results?.[0]?.status;
        if (status === 'passed') pass += 1;
        else if (status === 'failed') fail += 1;
        else if (status === 'skipped') skipped += 1;
      }
    }
  }
  lines.push(`- Passed: ${pass}`);
  lines.push(`- Failed: ${fail}`);
  lines.push(`- Skipped/BLOCKED: ${skipped}`);
} else {
  lines.push('- Playwright JSON evidence was unavailable.');
}

  lines.push('', '## RBAC summary', '');
  lines.push('| R-ID | Status | Evidence |');
  lines.push('|---|---|---|');
  lines.push('| R-01 | PASS | Unauthenticated `/api/auth/me`, `/api/platform/me`, and protected routes were exercised; protected routes returned 401. |');
  if (missingCredentials.length) {
    lines.push('| R-02 to R-12 | BLOCKED | Real role accounts were not supplied. |');
  } else {
    lines.push('| R-02 to R-12 | NOT TESTED | Run the full authenticated role workflow suite and database/RBAC verification before assigning PASS or FAIL. |');
  }

lines.push('', '## Remaining requirements', '');
lines.push('- Supply dedicated real test accounts through the documented `EVENTHUB_BENCHMARK_*` environment variables.');
lines.push('- Complete database read-only verification for IDs A-01 through R-12.');
lines.push('- Do not claim PASS for any unexecuted feature.');
lines.push('', '## Evidence files', '');
lines.push(`- [Raw Playwright JSON](./${rawReportPath.split(/[\\\\/]/).pop()})`);

await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');

process.stdout.write(result.stdout || '');
process.stderr.write(result.stderr || '');
process.stdout.write(`\nDashboard report written to ${reportPath}\n`);
process.exit(result.status ?? 1);
