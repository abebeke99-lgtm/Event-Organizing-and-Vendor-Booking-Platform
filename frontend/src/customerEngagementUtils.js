export function parseReviewPhotoUrls(value) {
  return [...new Set(String(value || '')
    .split(/[\n,]+/)
    .map((url) => url.trim())
    .filter(Boolean))];
}

export function groupEngagementNotifications(items, now = new Date()) {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const groups = new Map([['Today', []], ['Earlier', []]]);
  for (const item of items || []) {
    const createdAt = new Date(item.createdAt || item.created_at || 0);
    const label = !Number.isNaN(createdAt.getTime()) && createdAt >= todayStart ? 'Today' : 'Earlier';
    groups.get(label).push(item);
  }
  return [...groups]
    .filter(([, notifications]) => notifications.length > 0)
    .map(([label, notifications]) => ({ label, notifications }));
}

export function getEngagementUnreadCount(items) {
  return (items || []).filter((item) => !(item.read || item.status === 'read')).length;
}
