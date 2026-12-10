import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
const statusCards = appSource.slice(
  appSource.indexOf('<div className="system-status-grid"'),
  appSource.indexOf('<nav className="system-management-tabs"', appSource.indexOf('<div className="system-status-grid"')),
);
const statusLayoutStyles = stylesSource.slice(
  stylesSource.indexOf('.system-status-grid{'),
  stylesSource.indexOf('.system-management-tabs{', stylesSource.indexOf('.system-status-grid{')),
);

test('system status cards use a compact responsive row with a 40px icon', () => {
  assert.match(statusCards, /system-status-icon/);
  assert.match(statusCards, /system-status-card-content/);
  assert.match(statusCards, /system-status-card-label" title=\{title\}/);
  assert.match(statusCards, /system-status-card-value/);
  assert.match(statusCards, /system-status-card-detail/);
  assert.match(statusLayoutStyles, /grid-template-columns:repeat\(5,minmax\(0,1fr\)\);align-items:stretch;gap:10px/);
  assert.match(statusLayoutStyles, /@media\(max-width:1100px\)\{\.system-status-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)\}\}/);
  assert.match(statusLayoutStyles, /@media\(max-width:760px\)\{\.system-status-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.match(statusLayoutStyles, /@media\(max-width:480px\)\{\.system-status-grid\{grid-template-columns:minmax\(0,1fr\)\}\}/);
  assert.match(statusLayoutStyles, /width:40px;height:40px;flex:0 0 40px/);
  assert.match(statusLayoutStyles, /flex-direction:column;gap:2px;min-width:0/);
  assert.doesNotMatch(stylesSource, /\.system-status-card\{[^}]*position:absolute/);
  assert.doesNotMatch(stylesSource, /\.system-status-card>strong\{[^}]*margin-top:-/);
  assert.doesNotMatch(stylesSource, /\.system-status-card>strong\{[^}]*transform:/);
});

test('connection cards report real backend, database, and frontend health independently', () => {
  assert.match(statusCards, /title: 'System Status'/);
  assert.match(statusCards, /title: 'Database'/);
  assert.match(statusCards, /title: 'API Status'/);
  assert.match(statusCards, /backendReachable === true \? 'Connected' : backendReachable === false \? 'Disconnected'/);
  assert.match(statusCards, /backendReachable === false\s+\? 'Unavailable'/);
  assert.match(statusCards, /systemHealth\?\.databaseConnection\?\.connected === true/);
  assert.match(statusCards, /systemHealth\?\.databaseConnection\?\.connected === false/);
  assert.match(statusCards, /systemInfo\?\.api\?\.status === 'operational'/);
  assert.match(statusCards, /checkedAt !== undefined/);
  assert.match(appSource, /apiClient\.get\('\/health'/);
  assert.match(appSource, /timeout: SYSTEM_HEALTH_TIMEOUT_MS/);
  assert.match(appSource, /validateStatus: \(\) => true/);
  assert.match(appSource, /window\.setInterval/);
  assert.match(appSource, /window\.clearInterval/);
  assert.match(appSource, /activeRequest\?\.abort\(\)/);
  assert.match(statusCards, /configuration\.payments\?\.configured/);
  assert.match(statusCards, /systemVersion\?\.commit/);
  assert.match(statusCards, /systemVersion \? 'Not reported'/);
  assert.match(statusCards, /value === 'Not reported' \? 'is-muted' : ''/);
  assert.match(statusCards, /system-status-indicator" aria-hidden="true"/);
  assert.match(stylesSource, /system-status-card-checked-at/);
  assert.match(stylesSource, /system-status-spin/);
  assert.match(stylesSource, /is-success \.system-status-indicator\{background:var\(--theme-success-dark\)\}/);
  assert.match(stylesSource, /is-warning \.system-status-indicator\{background:var\(--theme-warning-dark\)\}/);
  assert.match(stylesSource, /is-error \.system-status-indicator\{background:var\(--theme-danger-dark\)\}/);
  assert.match(stylesSource, /\.system-status-card-value\.is-muted\{color:var\(--theme-text\)\}/);
  assert.match(stylesSource, /html\[data-theme="dark"\] \.system-status-card-value\{color:var\(--theme-white\)\}/);
});
