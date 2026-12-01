import React, { useState, useEffect } from 'react';
import apiClient from '../api/axios.js';

function NotificationDropdown({ role, onMarkRead, onMarkAllRead }) {
  const [items, setItems] = useState([]);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    let endpoint;
    if (role === 'admin') {
      endpoint = '/admin/notifications?page=1&pageSize=8';
    } else if (role === 'provider') {
      endpoint = '/platform/notifications?page=1&pageSize=8';
    } else if (role === 'customer') {
      endpoint = '/customer/notifications?page=1&pageSize=8';
    }

    if (!endpoint) {
      setLoading(false);
      return undefined;
    }

    const fetchNotifications = async () => {
      setLoading(true);
      try {
        const response = await apiClient.get(endpoint, { signal: controller.signal });
        if (!active) return;
        if (!Array.isArray(response?.data)) throw new Error('Invalid notifications response.');
        setItems(response.data);
        setUnreadTotal(response.unreadCount || 0);
      } catch (issue) {
        if (active && issue.name !== 'AbortError') setError(issue.message || 'Notifications could not be loaded.');
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchNotifications();

    return () => {
      active = false;
      controller.abort();
    };
  }, [role]);

  const handleMarkRead = async (notificationId) => {
    if (onMarkRead) {
      await onMarkRead(notificationId);
    }
    setItems((items) => items.map((item) => item.id === notificationId ? { ...item, read: true, status: 'read' } : item));
    setUnreadTotal((count) => count === null ? null : Math.max(0, count - 1));
  };

  const handleMarkAllRead = async () => {
    if (onMarkAllRead) {
      await onMarkAllRead();
    }
    setItems((items) => items.map((item) => ({ ...item, read: true, status: 'read' })));
    setUnreadTotal(0);
  };

  if (loading) return null;
  if (error) return <span className="text-eventhub-danger">{error}</span>;

  return (
    <div className="relative">
      <button
        className="relative inline-flex items-center rounded-md bg-white p-1.5 text-eventhub-gray-500 hover:text-eventhub-primary transition-colors"
        aria-label="Notifications"
        aria-expanded="false"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path className="stroke-eventhub-primary" strokeWidth={2} d="M22 11.08V12a1 1 0 01-1 1h-7.98a1 1 0 01-.95-.58L7 19.17a1 1 0 01-.42.39l-3.33-1.07a1 1 0 01-.79-.5l1.91-6.05a1 1 0 01.57-.28l3.96 1.65a1 1 0 01.57.28l1.91 6.05a1 1 0 01-.39.79l-3.33 1.07a1 1 0 01-.57.2L5.98 15H4a1 1 0 01-1-1v-1.08a1 1 0 01.54-.84l3.33-1.07a1 1 0 01.79.5l1.91 6.05a1 1 0 01.57.28l3.96-1.65a1 1 0 01.57-.28l1.91-6.05a1 1 0 01.39-.79L7 12.08a1 1 0 01.54.84l3.33 1.07a1 1 0 01.79.5l1.91-6.05a1 1 0 01-.39-.78l-3.33-1.07a1 1 0 01-.57-.2L22 11.08z"/>
          <path className="stroke-eventhub-primary" strokeWidth={2} d="M22 4l-4 4-6.3-6.33a1 1 0 01-.45-.85H5.5a1 1 0 01-.45-.85L1.5 10.7a1 1 0 01.04-1.89l3.34-5.05a1 1 0 011.3 0l3.34 5.05a1 1 0 01.04 1.89L20.5 9.25a1 1 0 01.45.85zM7 20V10a2 2 0 012-2h2a2 2 0 012 2v10M7 20l4.89-8.11 1.44 5.33L7 20zm6.5-7.25l-1.58 2.11L12 14l-4.16 2.89 1.27 4.66 6.64-4.06L13.5 12.75z"/>
        </svg>
        {unreadTotal > 0 && <span className="absolute -top-0.5 -right-0.5 rounded-full bg-eventhub-primary text-xs text-white w-3 h-3 flex items-center justify-center">{unreadTotal}</span>}
      </button>
      
      {items.length > 0 && (
        <div
          className="absolute right-0 mt-2 w-56 rounded-md bg-white border border-eventhub-border shadow-lg py-2 z-50"
          role="menu"
          aria-label="Notifications"
        >
          <div className="px-2 py-1 text-sm text-eventhub-muted border-b border-eventhub-border">
            <strong>Notifications</strong>
            {unreadTotal > 0 && <span className="ml-2 text-eventhub-primary font-medium">{unreadTotal} unread</span>}
          </div>
          <div className="max-h-40 overflow-y-auto">
            {items.length === 0 ? (
              <div className="px-2 py-2 text-center text-eventhub-muted">No notifications</div>
            ) : (
              items.slice(0, 8).map((item) => (
                <div
                  key={item.id}
                  className="px-2 py-1 flex items-start gap-3 border-b last:border-0 last:border-eventhub-border {item.read ? '' : 'border-eventhub-primary/20'}"
                  role="menuitem"
                  aria-grabbed={false}
                >
                  <span className="w-2 h-2 rounded-full {item.read ? 'bg-eventhub-gray' : 'bg-eventhub-primary'} flex-shrink-0 ml-1"/>
                  <div className="flex-1 min-w-0">
                    <strong className="text-eventhub-text truncate">{item.title}</strong>
                    <p className="text-eventhub-muted text-xs mt-0.5 truncate">{item.message}</p>
                  </div>
                  <span className="text-eventhub-muted text-xs ml-2">{new Date(item.createdAt || item.created_at).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
          {items.length > 0 && (
            <div className="px-2 py-1 text-right text-xs text-eventhub-muted">
              <button onClick={handleMarkAllRead} className="underline text-eventhub-primary cursor-pointer">
                Mark all as read
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default NotificationDropdown;