export function getEmailDeliveryStatus(integration) {
  if (!integration?.configured) return 'not_configured';
  return integration.status === 'failed' || integration.status === 'needs_attention'
    ? 'needs_attention'
    : 'configured';
}

export function getNotificationStatusLabel(status, labels) {
  if (status === 'configured') return labels.configured;
  if (status === 'not_configured') return labels.notConfigured;
  if (status === 'needs_attention') return labels.needsAttention;
  if (status === 'not_supported') return labels.notSupported;
  return labels.checking;
}

export async function fetchNotificationChannelStatuses(client, options = {}) {
  const response = await client.get('/admin/settings/notification-channel-status', options);
  const channels = response?.data?.channels;
  const allowedStatuses = new Set(['configured', 'not_configured', 'needs_attention', 'not_supported']);
  if (!channels || !['inApp', 'email', 'sms'].every((name) => (
    allowedStatuses.has(channels[name]?.status)
  ))) {
    throw new Error('The notification channel status response was invalid.');
  }
  return channels;
}
