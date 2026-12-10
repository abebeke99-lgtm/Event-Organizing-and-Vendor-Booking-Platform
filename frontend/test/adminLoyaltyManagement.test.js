import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const pageSource = await readFile(new URL('../src/AdminLoyaltyManagement.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/adminLoyaltyManagement.css', import.meta.url), 'utf8');

test('loyalty management presents programs and customer point updates in the redesigned page', () => {
  assert.match(pageSource, /<h1 id="loyalty-title">Loyalty Management<\/h1>/);
  assert.match(pageSource, /Customer Points/);
  assert.match(pageSource, /Last updated \$\{lastUpdated\}/);
  assert.match(stylesSource, /\.loyalty-view-tabs button\[aria-current="page"\][\s\S]*?background:\s*var\(--theme-primary\)/);
  assert.match(stylesSource, /\.loyalty-summary-card[\s\S]*?border-radius: 14px/);
});

test('existing program edits and audited customer point adjustments remain API-backed', () => {
  assert.match(pageSource, /apiClient\.patch\(`\/admin\/loyalty-programs\/\$\{modal\.id\}`/);
  assert.match(pageSource, /apiClient\.post\(`\/admin\/loyalty-customers\/\$\{pointsModal\.customer\.id\}\/adjustments`/);
  assert.match(pageSource, /reason: pointsForm\.reason\.trim\(\)/);
  assert.match(pageSource, /apiClient\.get\(`\/admin\/loyalty-customers\/\$\{customer\.id\}\/transactions`/);
});
