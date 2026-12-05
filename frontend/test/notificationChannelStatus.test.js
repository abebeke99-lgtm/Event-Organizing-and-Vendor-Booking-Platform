import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  fetchNotificationChannelStatuses,
  getEmailDeliveryStatus,
  getNotificationStatusLabel,
} from '../src/notificationChannelStatus.js';

const appSource = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
const componentSource = await readFile(
  new URL('../src/components/NotificationChannelStatus.jsx', import.meta.url),
  'utf8',
);
const stylesSource = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');

test('email status matches the integration registry configured and failed states', () => {
  assert.equal(getEmailDeliveryStatus({ configured: false, status: 'not_configured' }), 'not_configured');
  assert.equal(getEmailDeliveryStatus({ configured: true, status: 'configured' }), 'configured');
  assert.equal(getEmailDeliveryStatus({ configured: true, status: 'working' }), 'configured');
  assert.equal(getEmailDeliveryStatus({ configured: true, status: 'failed' }), 'needs_attention');
});

test('channel labels and badge status are rendered as separate accessible elements with state icons', () => {
  assert.match(componentSource, /<strong>\{label\}<\/strong>/);
  assert.match(componentSource, /className=\{\`notification-channel-badge is-\$\{status \|\| 'checking'\}\`\}/);
  assert.match(componentSource, /aria-label=\{\`\$\{label\}: \$\{statusLabel\}\`\}/);
  assert.match(componentSource, /status === 'configured'\) return <CircleCheck/);
  assert.match(componentSource, /return <AlertTriangle/);
  assert.match(componentSource, /return <Info/);
  assert.match(stylesSource, /\.notification-channel-badge\.is-configured/);
  assert.match(stylesSource, /\.notification-channel-badge\.is-not_configured,.notification-channel-badge\.is-needs_attention/);
  assert.match(stylesSource, /\.notification-channel-badge\.is-not_supported/);
  assert.match(stylesSource, /\.notification-channel-name strong\{min-width:0;overflow-wrap:anywhere/);
  assert.match(stylesSource, /\.notification-channel-badge\{[^}]*white-space:nowrap/);
});

test('email action opens Integrations and targets the SMTP card', () => {
  assert.match(componentSource, /href="\?tab=integrations#integration-email"/);
  assert.match(componentSource, /onClick=\{onGoToIntegrations\}/);
  assert.match(appSource, /function openEmailIntegration\(event\)[\s\S]*?selectTab\('integrations'\)/);
  assert.match(appSource, /url\.hash = 'integration-email'/);
  assert.match(appSource, /id=\{integration\.id === 'email' \? 'integration-email' : undefined\}/);
  assert.match(appSource, /getElementById\('integration-email'\)\?\.scrollIntoView/);
  assert.match(appSource, /getEmailDeliveryStatus\(\{ configured: integration\.configured, status \}\)/);
  assert.match(appSource, /getNotificationStatusLabel\(emailVerificationStatus, notificationStatusLabels\)/);
});

test('refresh fetches current statuses and applies the returned channel state', async () => {
  const updatedChannels = {
    inApp: { status: 'configured' },
    email: { status: 'configured' },
    sms: { status: 'not_supported' },
  };
  let requestedPath = '';
  let appliedChannels = null;
  const client = {
    async get(path) {
      requestedPath = path;
      return { data: { channels: updatedChannels } };
    },
  };

  appliedChannels = await fetchNotificationChannelStatuses(client);

  assert.equal(requestedPath, '/admin/settings/notification-channel-status');
  assert.deepEqual(appliedChannels.email, { status: 'configured' });
  assert.match(componentSource, /onClick=\{onRefresh\}/);
  assert.match(appSource, /setNotificationChannelStatuses\(channels\)/);
});

test('email channel helper stays attached to its row and notification controls stay gated', () => {
  assert.match(componentSource, /notification-channel-email-help/);
  assert.match(componentSource, /<Info size=\{13\} aria-hidden="true" \/><span>\{emailSecretsNote\}<\/span>/);
  assert.match(appSource, /disabled=\{saving \|\| !emailNotificationsEnabled\}/);
  assert.match(appSource, /emailNotificationDisabledReason/);
});
