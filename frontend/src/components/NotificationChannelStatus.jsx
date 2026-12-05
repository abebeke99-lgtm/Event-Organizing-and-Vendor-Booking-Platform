import React from 'react';
import {
  AlertTriangle,
  Bell,
  CircleCheck,
  Info,
  Mail,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import { getNotificationStatusLabel } from '../notificationChannelStatus.js';

const CHANNELS = [
  { id: 'inApp', icon: Bell },
  { id: 'email', icon: Mail },
  { id: 'sms', icon: MessageSquare },
];

function StatusIcon({ status }) {
  if (status === 'configured') return <CircleCheck size={14} aria-hidden="true" />;
  if (status === 'not_supported' || !status) return <Info size={14} aria-hidden="true" />;
  return <AlertTriangle size={14} aria-hidden="true" />;
}

export default function NotificationChannelStatus({
  channels,
  loading,
  error,
  announcement,
  labels,
  emailSecretsNote,
  goToIntegrationsLabel,
  onRefresh,
  onGoToIntegrations,
}) {
  return (
    <section className="notification-channel-status-block" aria-labelledby="notification-channel-status-title">
      <header className="notification-channel-status-heading">
        <h4 id="notification-channel-status-title">{labels.title}</h4>
        <button
          type="button"
          className="notification-channel-refresh"
          aria-label={loading ? labels.refreshing : labels.refresh}
          title={loading ? labels.refreshing : labels.refresh}
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshCw size={15} className={loading ? 'is-spinning' : undefined} aria-hidden="true" />
        </button>
      </header>
      <div className="notification-channel-rows">
        {CHANNELS.map(({ id, icon: ChannelIcon }) => {
          const channel = channels?.[id];
          const status = channel?.status || '';
          const statusLabel = getNotificationStatusLabel(status, labels);
          const label = labels.channels[id];
          const emailNeedsAction = id === 'email'
            && (status === 'not_configured' || status === 'needs_attention');
          return (
            <article
              className="notification-channel-row"
              key={id}
              role="group"
              aria-label={`${label}: ${statusLabel}`}
            >
              <div className="notification-channel-row-heading">
                <div className="notification-channel-name">
                  <ChannelIcon size={16} aria-hidden="true" />
                  <strong>{label}</strong>
                </div>
                <span className={`notification-channel-badge is-${status || 'checking'}`}>
                  <StatusIcon status={status} />
                  <span>{statusLabel}</span>
                </span>
              </div>
              {channel?.reason && <p className="notification-channel-reason">{channel.reason}</p>}
              {channel?.effect && <p className="notification-channel-effect">{channel.effect}</p>}
              {id === 'email' && (
                <div className="notification-channel-email-help">
                  <p><Info size={13} aria-hidden="true" /><span>{emailSecretsNote}</span></p>
                  {emailNeedsAction && (
                    <a href="?tab=integrations#integration-email" onClick={onGoToIntegrations}>
                      {goToIntegrationsLabel}
                    </a>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {error && <p className="notification-channel-status-error" role="alert">{error}</p>}
      <p className="notification-channel-status-live" role="status" aria-live="polite" aria-atomic="true">
        {loading ? labels.checking : announcement}
      </p>
    </section>
  );
}
