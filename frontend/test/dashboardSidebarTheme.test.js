import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const theme = await readFile(new URL('../src/theme.css', import.meta.url), 'utf8');
const sidebarStyles = await readFile(new URL('../src/dashboardSidebar.css', import.meta.url), 'utf8');
const entrypoint = await readFile(new URL('../src/main.jsx', import.meta.url), 'utf8');

test('all dashboard roles share the accessible blue sidebar and clean dashboard surfaces', () => {
  assert.match(theme, /--theme-sidebar-gradient-start:\s*#126C9B/);
  assert.match(theme, /--theme-sidebar-gradient-end:\s*#1479B0/);
  assert.match(theme, /--theme-sidebar-active-background:\s*#FFFFFF/);
  assert.match(theme, /--theme-sidebar-active-text:\s*#0B4E75/);
  assert.match(theme, /--theme-dashboard-page:\s*#F7F9FC/);
  assert.match(theme, /--theme-dashboard-border:\s*#E5EAF0/);
  assert.ok(sidebarStyles.includes('.app-shell.dashboard-admin-shell'));
  assert.ok(sidebarStyles.includes('.app-shell.dashboard-role-shell'));
  assert.ok(sidebarStyles.includes('linear-gradient('));
  assert.ok(sidebarStyles.includes('var(--theme-sidebar-active-background)'));
  assert.ok(entrypoint.includes("import './dashboardSidebar.css';"));
});
