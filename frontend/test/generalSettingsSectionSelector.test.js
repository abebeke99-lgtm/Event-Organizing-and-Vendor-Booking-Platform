import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  GENERAL_SETTINGS_SECTIONS,
  getGeneralSettingsSectionDirty,
  getGeneralSettingsSectionForField,
  getDefaultGeneralSettingsSection,
  resolveGeneralSettingsSection,
} from '../src/generalSettingsSections.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

test('each setup chip selects and controls only its matching rendered panel', () => {
  assert.match(appSource, /role="tablist" aria-label="General settings sections"/);
  for (const { id } of GENERAL_SETTINGS_SECTIONS) {
    assert.match(appSource, new RegExp(`selectedGeneralSection === '${id}'.{0,180}role="tabpanel" aria-labelledby="general-section-tab-${id}"`, 's'));
    assert.match(appSource, new RegExp(`id="general-section-tab-${id}"[\\s\\S]{0,300}role="tab"`));
    assert.ok(appSource.includes('aria-controls={`general-section-${sectionId}`}'));
  }
  assert.match(appSource, /onClick=\{\(event\) => selectGeneralSection\(sectionId, \{ focusHeading: event\.detail === 0 \}\)\}/);
  assert.match(appSource, /dirtySection && <i className="general-unsaved-dot"/);
  assert.match(appSource, /aria-current=\{selectedGeneralSection === sectionId \? 'true' : undefined\}/);
});

test('section selection resolves deep links, remembered choices, and unknown values', () => {
  for (const { id } of GENERAL_SETTINGS_SECTIONS) {
    assert.equal(resolveGeneralSettingsSection(`?tab=general&section=${id}`, 'office'), id);
  }
  assert.equal(resolveGeneralSettingsSection('?tab=general&section=missing', 'registration'), 'office');
  assert.equal(resolveGeneralSettingsSection('', 'payments'), 'payments');
  assert.equal(resolveGeneralSettingsSection('', 'missing', { platform: 'configured', office: 'configured' }), 'platform');
  assert.equal(getDefaultGeneralSettingsSection({ platform: 'configured', office: 'configured', payments: 'attention' }), 'payments');
  assert.ok(appSource.includes("url.searchParams.set('section', sectionId)"));
  assert.ok(appSource.includes("window.history.pushState({}, '', `${url.pathname}${url.search}${url.hash}`)"));
});

test('section dirty state is based on the shared settings values and maps server fields', () => {
  const saved = { platform_name: 'EventHub', office_name: 'HQ', support_email: 'help@example.test' };
  const draft = { ...saved, office_name: 'New HQ' };
  assert.equal(getGeneralSettingsSectionDirty('office', draft, saved), true);
  assert.equal(getGeneralSettingsSectionDirty('platform', draft, saved), false);
  assert.equal(getGeneralSettingsSectionForField('support_email'), 'contact');
  assert.equal(getGeneralSettingsSectionForField('office_latitude'), 'office');
  assert.equal(getGeneralSettingsSectionForField('unknown_field'), null);
});

test('selector supports error switching, live status refresh, keyboard navigation, and horizontal touch scrolling', () => {
  assert.match(appSource, /function handleGeneralSectionKeyDown/);
  assert.match(appSource, /event\.key === 'ArrowRight'/);
  assert.match(appSource, /event\.key === 'ArrowLeft'/);
  assert.match(appSource, /event\.key === 'Home'/);
  assert.match(appSource, /event\.key === 'End'/);
  assert.match(appSource, /function reportGeneralSettingsValidation/);
  assert.match(appSource, /selectGeneralSection\(firstSection, \{ historyMode: 'replace' \}\)/);
  assert.match(appSource, /focusGeneralSettingsField\(firstDetail\.field, firstSection\)/);
  assert.match(appSource, /await refreshGeneralSetupStatuses\(\)/);
  assert.match(appSource, /setSetupStatuses\(response\.data\.sections\)/);
  assert.match(appSource, /setSettings\(\(current\) => \(\{ \.\.\.current, \[key\]: value \}\)\)/);
  assert.match(appSource, /aria-live="polite"/);
  assert.match(stylesSource, /\.general-setup-checklist\{[^}]*overflow-x:auto/);
  assert.match(stylesSource, /\.general-setup-chip\{[^}]*white-space:nowrap/);
  assert.match(stylesSource, /\.general-setup-chip:focus-visible/);
});
