export function formatDashboardDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseDashboardDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' || !value.trim()) return null;

  const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let date;
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    date = new Date(Number(year), Number(month) - 1, Number(day));
    if (date.getFullYear() !== Number(year)
      || date.getMonth() !== Number(month) - 1
      || date.getDate() !== Number(day)) return null;
  } else {
    date = new Date(value.trim());
  }
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatUpcomingEventDate(value) {
  return parseDashboardDate(value)?.toLocaleDateString() ?? null;
}

export function getDashboardDateRange(preset, now = new Date(), customRange = {}) {
  const endDate = formatDashboardDate(now);
  if (preset === 'custom') {
    return { startDate: customRange.startDate || endDate, endDate: customRange.endDate || endDate };
  }
  if (preset === 'monthly') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: formatDashboardDate(start), endDate };
  }
  if (preset === 'yearly') {
    const start = new Date(now.getFullYear(), 0, 1);
    return { startDate: formatDashboardDate(start), endDate };
  }
  const days = preset === 'today' ? 1 : preset === '7d' ? 7 : 30;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  return { startDate: formatDashboardDate(start), endDate };
}
