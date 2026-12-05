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

test('system status cards stack their label, value, and helper text beside a 44px icon', () => {
  assert.match(statusCards, /system-status-icon/);
  assert.match(statusCards, /system-status-card-content/);
  assert.match(statusCards, /system-status-card-label" title=\{title\}/);
  assert.match(statusCards, /system-status-card-value/);
  assert.match(statusCards, /system-status-card-detail/);
  assert.match(statusLayoutStyles, /grid-template-columns:repeat\(auto-fit,minmax\(220px,1fr\)\)/);
  assert.match(statusLayoutStyles, /gap:16px/);
  assert.match(statusLayoutStyles, /width:44px;height:44px;flex:0 0 44px/);
  assert.match(statusLayoutStyles, /flex-direction:column;gap:4px;min-width:0/);
  assert.doesNotMatch(stylesSource, /\.system-status-card\{[^}]*position:absolute/);
  assert.doesNotMatch(stylesSource, /\.system-status-card>strong\{[^}]*margin-top:-/);
  assert.doesNotMatch(stylesSource, /\.system-status-card>strong\{[^}]*transform:/);
});

test('status summaries preserve their real endpoint values and expose readable state indicators', () => {
  assert.match(statusCards, /systemHealth\?\.status/);
  assert.match(statusCards, /systemHealth\?\.database/);
  assert.match(statusCards, /configuration\.payments\?\.configured/);
  assert.match(statusCards, /systemVersion\?\.commit/);
  assert.match(statusCards, /systemVersion \? 'Not reported'/);
  assert.match(statusCards, /value === 'Not reported' \? 'is-muted' : ''/);
  assert.match(statusCards, /system-status-indicator" aria-hidden="true"/);
  assert.match(stylesSource, /is-success \.system-status-indicator\{background:#187747\}/);
  assert.match(stylesSource, /is-warning \.system-status-indicator\{background:#946200\}/);
  assert.match(stylesSource, /is-error \.system-status-indicator\{background:#b42318\}/);
  assert.match(stylesSource, /\.system-status-card-value\.is-muted\{color:#5e6a80\}/);
  assert.match(stylesSource, /html\[data-theme="dark"\] \.system-status-card-value\{color:#e7edf7\}/);
});
