import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  Package,
  Printer,
  RefreshCw,
  ShoppingBag,
  TrendingUp,
  UsersRound,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import './providerReports.css';

const SECTIONS = [
  ['events', 'Event Reports', CalendarDays],
  ['services', 'Service Reports', CheckCircle2],
  ['bookings', 'Booking Reports', BarChart3],
  ['customers', 'Customer Reports', UsersRound],
  ['finance', 'Financial Reports', TrendingUp],
  ['products', 'Product & Business Reports', Package],
];
const BOOKING_STATUSES = [
  'requested', 'under_review', 'quoted', 'accepted', 'confirmed', 'in_progress',
  'completed', 'rejected', 'cancelled',
];
const PAYMENT_STATUSES = [
  'pending', 'authorized', 'paid', 'partially_refunded', 'refunded',
  'refund_pending', 'failed', 'cancelled',
];
const EVENT_STATUSES = [
  'draft', 'pending_approval', 'active', 'published', 'booked', 'in_progress',
  'completed', 'rejected', 'cancelled', 'upcoming', 'open',
];
const CHART_COLORS = ['var(--theme-primary)', 'var(--theme-success)', 'var(--theme-warning-dark)', 'var(--theme-danger)', 'var(--theme-primary-hover)', 'var(--theme-primary-dark)', 'var(--theme-muted)'];
const EXPORT_PAGE_SIZE = 500;
const MAX_EXPORT_ROWS = 10000;

function localDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return localDate(date);
}

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86400000);
}

function initialRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { from: localDate(start), to: localDate(end) };
}

function rangeForPreset(preset, today = new Date()) {
  const end = localDate(today);
  const currentMonthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  if (preset === 'today') return { from: end, to: end };
  if (preset === 'yesterday') {
    const yesterday = shiftDate(end, -1);
    return { from: yesterday, to: yesterday };
  }
  if (preset === 'last7') return { from: shiftDate(end, -6), to: end };
  if (preset === 'last30') return { from: shiftDate(end, -29), to: end };
  if (preset === 'thisMonth') return { from: localDate(currentMonthStart), to: end };
  if (preset === 'lastMonth') {
    const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    const lastMonthStart = new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1);
    return { from: localDate(lastMonthStart), to: localDate(lastMonthEnd) };
  }
  if (preset === 'thisYear') return { from: `${today.getFullYear()}-01-01`, to: end };
  return initialRange();
}

function queryString(values) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== undefined && value !== null) params.set(key, String(value));
  }
  return params.toString();
}

function dateLabel(value, options = { month: 'short', day: 'numeric' }) {
  if (!value) return '—';
  const normalized = String(value).slice(0, 10);
  const date = new Date(`${normalized}T12:00:00`);
  return Number.isNaN(date.getTime()) ? normalized : new Intl.DateTimeFormat(undefined, options).format(date);
}

function money(value, currency = 'ETB') {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
}

async function exportPdf() {
  const exportSection = section;
  const exportDateFrom = dateFrom;
  const exportDateTo = dateTo;
  const exportFilters = { ...filters };
  setExporting(true);
  setNotice('');
  try {
    const exportReport = await loadExportReport(exportSection, exportDateFrom, exportDateTo, exportFilters);
    setPrintReport(exportReport);
    await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    window.print();
  } catch (issue) {
    setNotice(`PDF export failed: ${reportError(issue)}`);
  } finally {
    setPrintReport(null);
    setExporting(false);
  }
}

function currencyBreakdown(rows = [], key) {
  if (!rows.length) return '—';
  return rows.map((row) => `${money(row[key], row.currency)}`).join(' · ');
}

function number(value) {
  return Number(value || 0).toLocaleString();
}

function reportError(error) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || 'Reports could not be loaded.';
}

function safeCell(value) {
  const text = String(value ?? '');
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
}

function csvCell(value) {
  return `"${safeCell(value).replaceAll('"', '""')}"`;
}

function download(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function StatusChart({ rows, dataKey = 'count', nameKey = 'status' }) {
  if (!rows?.length) return <EmptyState>No status data in this date range.</EmptyState>;
  return <div className="provider-reports-chart provider-reports-donut-chart">
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie data={rows} dataKey={dataKey} nameKey={nameKey} innerRadius="57%" outerRadius="82%" paddingAngle={2}>
          {rows.map((row, index) => <Cell key={`${row[nameKey]}-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]}/>)}
        </Pie>
        <Tooltip formatter={(value, name) => [number(value), name]}/>
      </PieChart>
    </ResponsiveContainer>
  </div>;
}

function LinePanel({ title, rows, dataKey, name = title, color = 'var(--theme-primary)', formatTooltip }) {
  return <section className="provider-reports-panel">
    <div className="provider-reports-panel-heading"><h2>{title}</h2></div>
    {rows?.length ? <div className="provider-reports-chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="var(--theme-border)" vertical={false}/>
          <XAxis dataKey="period" tickFormatter={dateLabel} minTickGap={24} tick={{ fontSize: 10, fill: 'var(--theme-muted)' }}/>
          <YAxis allowDecimals={false} width={34} tick={{ fontSize: 10, fill: 'var(--theme-muted)' }}/>
          <Tooltip labelFormatter={dateLabel} formatter={formatTooltip || ((value) => number(value))}/>
          <Line type="monotone" dataKey={dataKey} name={name} stroke={color} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }}/>
        </LineChart>
      </ResponsiveContainer>
    </div> : <EmptyState>No report activity in this date range.</EmptyState>}
  </section>;
}

function EmptyState({ children = 'No data matches these filters.' }) {
  return <div className="provider-reports-empty"><FileText size={22}/><p>{children}</p></div>;
}

function LoadingState() {
  return <div className="provider-reports-loading" role="status" aria-busy="true">
    <span/><span/><span/><span/>
    <span className="sr-only">Loading reports</span>
  </div>;
}

function SummaryCard({ icon: Icon, label, value, note }) {
  return <article className="provider-reports-stat">
    <span className="provider-reports-stat-icon"><Icon size={19}/></span>
    <div><p>{label}</p><strong>{value}</strong><small>{note}</small></div>
  </article>;
}

function statusRows(rows = []) {
  return rows.map(({ status, count, orderValue }) => ({
    status: String(status || '').replaceAll('_', ' '),
    count: Number(count || 0),
    orderValue,
  }));
}

export default function ProviderReports({ api, user, onNavigate }) {
  const [range, setRange] = useState('last30');
  const initialDates = useMemo(initialRange, []);
  const [dateFrom, setDateFrom] = useState(initialDates.from);
  const [dateTo, setDateTo] = useState(initialDates.to);
  const [section, setSection] = useState('overview');
  const [filters, setFilters] = useState({
    eventCategory: '',
    eventStatus: '',
    serviceCategoryId: '',
    bookingStatus: '',
    paymentStatus: '',
    customerId: '',
    productId: '',
    vendorId: '',
  });
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [compare, setCompare] = useState(false);
  const [report, setReport] = useState(null);
  const [printReport, setPrintReport] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [comparisonError, setComparisonError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [reviewSummary, setReviewSummary] = useState(null);
  const [reviewError, setReviewError] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);

  const invalidRange = !dateFrom || !dateTo || daysBetween(dateFrom, dateTo) < 0 || daysBetween(dateFrom, dateTo) >= 366;
  const requestQuery = useMemo(() => queryString({
    section,
    dateFrom,
    dateTo,
    ...filters,
    page,
    pageSize,
  }), [dateFrom, dateTo, filters, page, pageSize, section]);
  const reviewPermission = user?.permissions?.includes('reviews.view_own') === true;

  function chooseRange(value) {
    setRange(value);
    if (value === 'custom') return;
    const next = rangeForPreset(value);
    setDateFrom(next.from);
    setDateTo(next.to);
    setPage(1);
  }

  function updateFilter(key, value) {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  }

  useEffect(() => {
    if (invalidRange) {
      setLoading(false);
      setError('Select a valid report range of 366 days or less.');
      setReport(null);
      setComparison(null);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setComparisonError('');
    setNotice('');
    const currentRequest = api(`/provider/dashboard/reports?${requestQuery}`, { signal: controller.signal });
    const previousDays = daysBetween(dateFrom, dateTo) + 1;
    const previousTo = shiftDate(dateFrom, -1);
    const previousFrom = shiftDate(previousTo, -(previousDays - 1));
    const previousQuery = queryString({
      section,
      dateFrom: previousFrom,
      dateTo: previousTo,
      ...filters,
      page,
      pageSize,
    });
    const comparisonRequest = compare
      ? api(`/provider/dashboard/reports?${previousQuery}`, { signal: controller.signal })
      : Promise.resolve(null);
    Promise.allSettled([currentRequest, comparisonRequest]).then(([currentResult, previousResult]) => {
      if (currentResult.status === 'rejected') throw currentResult.reason;
      const currentData = currentResult.value?.data;
      if (!currentData) throw new Error('Reports response did not include report data.');
      setReport(currentData);
      if (compare && previousResult.status === 'fulfilled') {
        setComparison(previousResult.value?.data || null);
      } else {
        setComparison(null);
        if (compare) setComparisonError(reportError(previousResult.reason));
      }
    }).catch((issue) => {
      if (!controller.signal.aborted) {
        setReport(null);
        setError(reportError(issue));
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, compare, dateFrom, dateTo, filters, invalidRange, page, pageSize, reload, requestQuery, section]);

  useEffect(() => {
    if (section !== 'services' || !reviewPermission) {
      setReviewSummary(null);
      setReviewError('');
      return undefined;
    }
    const controller = new AbortController();
    setReviewLoading(true);
    setReviewError('');
    api('/vendor/reviews', { signal: controller.signal })
      .then((response) => {
        const reviews = Array.isArray(response?.data) ? response.data : [];
        const published = reviews.filter((review) => review.status === 'published');
        const ratingCounts = [5, 4, 3, 2, 1].map((rating) => ({
          rating,
          count: published.filter((review) => Number(review.rating) === rating).length,
        }));
        setReviewSummary({
          count: published.length,
          average: published.length
            ? published.reduce((total, review) => total + Number(review.rating || 0), 0) / published.length
            : 0,
          ratingCounts,
        });
      })
      .catch((issue) => {
        if (!controller.signal.aborted) setReviewError(reportError(issue));
      })
      .finally(() => {
        if (!controller.signal.aborted) setReviewLoading(false);
      });
    return () => controller.abort();
  }, [api, reload, reviewPermission, section]);

  const access = printReport?.access || report?.access || {};
  const summary = printReport?.summary || report?.summary || {};
  const details = printReport?.details || report?.details || {};
  const financeRows = details.byCurrency || report?.summary?.revenueByCurrency || [];
  const totalRevenue = financeRows.length > 1
    ? 'Multiple currencies'
    : financeRows.length === 1
      ? money(financeRows[0].netRevenue ?? financeRows[0].amount, financeRows[0].currency)
      : access.finance ? 'No records' : 'Restricted';
  const sectionName = section === 'overview'
    ? 'Reports overview'
    : SECTIONS.find(([id]) => id === section)?.[1] || 'Reports';
  const dateRangeLabel = `${dateLabel(dateFrom, { month: 'short', day: 'numeric', year: 'numeric' })} – ${dateLabel(dateTo, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const visibleSections = SECTIONS.filter(([id]) => access[id]);
  const revenueChart = useMemo(() => {
    const rows = details.revenueTrend || [];
    const currencies = [...new Set(rows.map((row) => row.currency))];
    const grouped = new Map();
    for (const row of rows) {
      const period = String(row.period).slice(0, 10);
      const item = grouped.get(period) || { period };
      item[row.currency] = Number(row.amount || 0);
      grouped.set(period, item);
    }
    return { rows: [...grouped.values()], currencies };
  }, [details.revenueTrend]);

  async function loadExportReport(exportSection, exportDateFrom, exportDateTo, exportFilters) {
    const exportQuery = (exportPage) => queryString({
      section: exportSection,
      dateFrom: exportDateFrom,
      dateTo: exportDateTo,
      ...exportFilters,
      page: exportPage,
      pageSize: EXPORT_PAGE_SIZE,
    });
    const firstResponse = await api(`/provider/dashboard/reports?${exportQuery(1)}`);
    const firstReport = firstResponse?.data;
    if (!firstReport || firstReport.section !== exportSection) {
      throw new Error('The reports response did not include export data.');
    }

    const total = Number(firstReport.pagination?.total || 0);
    if (total > MAX_EXPORT_ROWS) {
      throw new Error(`This report contains ${number(total)} rows. Narrow the date range or filters to export up to ${number(MAX_EXPORT_ROWS)} rows at a time.`);
    }

    const rows = [...(firstReport.details?.rows || [])];
    const totalPages = Number(firstReport.pagination?.totalPages || 1);
    for (let exportPage = 2; exportPage <= totalPages; exportPage += 1) {
      const response = await api(`/provider/dashboard/reports?${exportQuery(exportPage)}`);
      if (!response?.data || response.data.section !== exportSection) {
        throw new Error('A report page could not be loaded for export.');
      }
      rows.push(...(response.data.details?.rows || []));
    }

    return {
      ...firstReport,
      details: { ...firstReport.details, rows },
    };
  }

  function exportRows(exportReport, exportSection) {
    const exportDetails = exportReport.details || {};
    const exportSummary = exportReport.summary || {};
    const exportAccess = exportReport.access || {};
    const appendTable = (targetRows, title, headings, entries) => {
      if (!entries?.length) return;
      targetRows.push([], [title], headings, ...entries);
    };
    if (exportSection === 'overview') {
      const rows = [
        ['Metric', 'Value'],
        ['Total events', exportAccess.events ? exportSummary.totalEvents : 'Restricted'],
        ['Total services', exportAccess.services ? exportSummary.totalServices : 'Restricted'],
        ['Total bookings', exportAccess.bookings ? exportSummary.totalBookings : 'Restricted'],
        ['Total customers', exportAccess.customers ? exportSummary.totalCustomers : 'Restricted'],
        ['Completed bookings', exportAccess.bookings ? exportSummary.completedBookings : 'Restricted'],
        ['Pending bookings', exportAccess.bookings ? exportSummary.pendingBookings : 'Restricted'],
        ['Booking success rate', exportAccess.bookings ? `${exportSummary.bookingSuccessRate}%` : 'Restricted'],
      ];
      for (const item of exportSummary.revenueByCurrency || []) rows.push(['Net revenue', money(item.amount, item.currency)]);
      if (exportAccess.events) {
        appendTable(rows, 'Event performance', ['Period', 'Events'], (exportDetails.eventPerformance || []).map((item) => [dateLabel(item.period), item.events]));
      }
      if (exportAccess.bookings) {
        appendTable(rows, 'Booking trend', ['Period', 'Bookings'], (exportDetails.bookingTrend || []).map((item) => [dateLabel(item.period), item.bookings]));
        appendTable(rows, 'Booking status distribution', ['Status', 'Bookings'], (exportDetails.bookingStatus || []).map((item) => [item.status, item.count]));
        appendTable(rows, 'Recent booking and payment activity', ['Type', 'Description', 'Status', 'Date'], (exportDetails.recentActivity || []).map((item) => [item.type, item.description, item.status, dateLabel(item.createdAt)]));
      }
      if (exportAccess.customers) {
        appendTable(rows, 'Customer growth', ['Period', 'New customers'], (exportDetails.customerGrowth || []).map((item) => [dateLabel(item.period), item.customers]));
      }
      if (exportAccess.finance) {
        appendTable(rows, 'Revenue trend', ['Period', 'Currency', 'Net revenue'], (exportDetails.revenueTrend || []).map((item) => [dateLabel(item.period), item.currency, item.amount]));
      }
      if (exportAccess.services) {
        appendTable(rows, 'Service performance', ['Service', 'Bookings'], (exportDetails.servicePerformance || []).map((item) => [item.service, item.bookings]));
      }
      return rows;
    }
    if (exportSection === 'events') {
      const rows = [
        ['Event', 'Category', 'Date', 'Status', 'Registrations', 'Attendance', 'Capacity utilization', 'Bookings'],
        ...(exportDetails.rows || []).map((row) => [
        row.title, row.category, dateLabel(row.startDate), row.status, row.registrations, row.attendance,
        row.capacity ? `${Math.round((row.attendance / row.capacity) * 100)}%` : 'Not set',
        row.bookings,
        ]),
      ];
      appendTable(rows, 'Event categories', ['Category', 'Events'], (exportDetails.categories || []).map((row) => [row.category || 'Uncategorized', row.events]));
      appendTable(rows, 'Vendor performance', ['Vendor', 'Bookings', 'Confirmed or completed'], (exportDetails.vendorPerformance || []).map((row) => [row.vendor, row.bookings, row.confirmedBookings]));
      return rows;
    }
    if (exportSection === 'services') {
      const rows = [
        ['Service', 'Category', 'Status', 'Bookings', 'Confirmed bookings', 'Quoted value', 'Net revenue'],
        ...(exportDetails.rows || []).map((row) => [
        row.service, row.category, row.status, row.bookings, row.confirmedBookings,
        currencyBreakdown(row.amountsByCurrency, 'quotedValue'),
        currencyBreakdown(row.amountsByCurrency, 'revenue'),
        ]),
      ];
      appendTable(rows, 'Service availability', ['Availability status', 'Dates'], (exportDetails.availability || []).map((row) => [row.status, row.dates]));
      return rows;
    }
    if (exportSection === 'bookings') return [
      ['Date', 'Event', 'Service', 'Status', 'Quoted value', 'Currency'],
      ...(exportDetails.rows || []).map((row) => [
        dateLabel(row.createdAt), row.event, row.service, row.status, row.amount, row.currency,
      ]),
      ...((exportDetails.statusDistribution || []).length ? [[], ['Booking status distribution'], ['Status', 'Bookings'], ...exportDetails.statusDistribution.map((row) => [row.status, row.count])] : []),
      ...((exportDetails.trend || []).length ? [[], ['Booking trend'], ['Period', 'Bookings'], ...exportDetails.trend.map((row) => [dateLabel(row.period), row.bookings])] : []),
    ];
    if (exportSection === 'customers') return [
      ['Metric', 'Value'],
      ['Total customers', exportDetails.summary?.totalCustomers || 0],
      ['New customers', exportDetails.summary?.newCustomers || 0],
      ['Active customers', exportDetails.summary?.activeCustomers || 0],
      ['Repeat customers', exportDetails.summary?.repeatCustomers || 0],
      ['Repeat customer rate', exportDetails.summary?.totalCustomers
        ? `${(100 * exportDetails.summary.repeatCustomers / exportDetails.summary.totalCustomers).toFixed(1)}%`
        : '0.0%'],
      [],
      ['Customer', 'Bookings', 'Last booking'],
      ...(exportDetails.rows || []).map((row) => [row.label, row.bookings, dateLabel(row.lastBooking)]),
      ...((exportDetails.growth || []).length ? [[], ['Customer growth'], ['Period', 'New customers'], ...exportDetails.growth.map((row) => [dateLabel(row.period), row.customers])] : []),
    ];
    if (exportSection === 'finance') {
      const rows = [['Record type', 'Currency', 'Status', 'Count', 'Amount', 'Gross revenue', 'Net revenue', 'Refunds', 'Successful payments', 'Pending payments', 'Failed payments']];
      for (const row of exportDetails.byCurrency || []) {
        rows.push([
          'Financial summary', row.currency, '', '', '', row.grossRevenue, row.netRevenue, row.refunds,
          row.successfulPayments, row.pendingPayments, row.failedPayments,
        ]);
      }
      for (const row of exportDetails.paymentStatuses || []) {
        rows.push(['Payment', row.currency, row.status, row.count, row.amount, '', '', '', '', '', '']);
      }
      for (const row of exportDetails.refundStatuses || []) {
        rows.push(['Refund', row.currency, row.status, row.count, row.amount, '', '', '', '', '', '']);
      }
      return rows;
    }
    const rows = [
      ['Product', 'Category', 'Status', 'Orders', 'Quantity ordered', 'Order value'],
      ...(exportDetails.rows || []).map((row) => [
        row.product, row.category, row.status, row.orders, row.quantity, row.orderValue,
      ]),
    ];
    appendTable(rows, 'Product order outcomes', ['Status', 'Orders', 'Order value'], (exportDetails.orderStatuses || []).map((row) => [row.status, row.count, row.orderValue]));
    appendTable(rows, 'Product request outcomes', ['Status', 'Requests'], (exportDetails.requestStatuses || []).map((row) => [row.status, row.count]));
    return rows;
  }

  async function exportCsv() {
    const exportSection = section;
    const exportDateFrom = dateFrom;
    const exportDateTo = dateTo;
    const exportFilters = { ...filters };
    const exportSectionName = exportSection === 'overview'
      ? 'Reports overview'
      : SECTIONS.find(([id]) => id === exportSection)?.[1] || 'Reports';
    const exportDateRangeLabel = `${dateLabel(exportDateFrom, { month: 'short', day: 'numeric', year: 'numeric' })} – ${dateLabel(exportDateTo, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    setExporting(true);
    setNotice('');
    try {
      const exportReport = await loadExportReport(exportSection, exportDateFrom, exportDateTo, exportFilters);
      const rows = exportRows(exportReport, exportSection);
      if (rows.length <= 1) {
        setNotice('There are no report records to export for this range.');
        return;
      }
      const csv = [
        ['EventHub', exportSectionName],
        ['Date range', exportDateRangeLabel],
        ['Generated', new Date().toLocaleString()],
        [],
        ...rows,
      ].map((row) => row.map(csvCell).join(',')).join('\r\n');
      download(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), `eventhub-${exportSection}-report-${exportDateFrom}-to-${exportDateTo}.csv`);
      setNotice('CSV report exported without customer contact or payment-reference data.');
    } catch (issue) {
      setNotice(`CSV export failed: ${reportError(issue)}`);
    } finally {
      setExporting(false);
    }
  }

  async function exportExcel() {
    const exportSection = section;
    const exportDateFrom = dateFrom;
    const exportDateTo = dateTo;
    const exportFilters = { ...filters };
    const exportSectionName = exportSection === 'overview'
      ? 'Reports overview'
      : SECTIONS.find(([id]) => id === exportSection)?.[1] || 'Reports';
    const exportDateRangeLabel = `${dateLabel(exportDateFrom, { month: 'short', day: 'numeric', year: 'numeric' })} – ${dateLabel(exportDateTo, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    setExporting(true);
    setNotice('');
    try {
      const exportReport = await loadExportReport(exportSection, exportDateFrom, exportDateTo, exportFilters);
      const excelModule = await import('exceljs');
      const Workbook = excelModule.default;
      const workbook = new Workbook();
      workbook.creator = 'EventHub';
      workbook.company = 'EventHub';
      workbook.title = exportSectionName;
      workbook.created = new Date();
      const sheet = workbook.addWorksheet('Report');
      sheet.addRow(['EventHub', exportSectionName]);
      sheet.addRow(['Date range', exportDateRangeLabel]);
      sheet.addRow(['Generated', new Date().toLocaleString()]);
      sheet.addRow([]);
      for (const row of exportRows(exportReport, exportSection)) sheet.addRow(row.map(safeCell));
      for (let columnNumber = 1; columnNumber <= sheet.columnCount; columnNumber += 1) {
        const values = sheet.getColumn(columnNumber).values;
        sheet.getColumn(columnNumber).width = Math.min(42, Math.max(14, ...values.map((value) => String(value || '').length + 2)));
      }
      sheet.getRow(1).font = { bold: true, size: 15, color: { argb: 'FF30235B' } };
      sheet.getRow(5).font = { bold: true, color: { argb: 'FF30235B' } };
      const buffer = await workbook.xlsx.writeBuffer();
      download(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `eventhub-${exportSection}-report-${exportDateFrom}-to-${exportDateTo}.xlsx`);
      setNotice('Excel report exported without customer contact or payment-reference data.');
    } catch (issue) {
      setNotice(`Excel export failed: ${reportError(issue)}`);
    } finally {
      setExporting(false);
    }
  }

  function clearFilters() {
    setFilters({
      eventCategory: '',
      eventStatus: '',
      serviceCategoryId: '',
      bookingStatus: '',
      paymentStatus: '',
      customerId: '',
      productId: '',
      vendorId: '',
    });
    setPage(1);
  }

  function navigateTo(targetWorkspace, targetView) {
    if (onNavigate?.length > 1) onNavigate(targetWorkspace, targetView);
    else onNavigate?.(targetView);
  }

  const pageCount = Math.max(1, report?.pagination?.totalPages || 1);
  const statusData = statusRows(details.statusDistribution || []);

  return <section className="provider-reports" aria-labelledby="provider-reports-title">
    <header className="provider-reports-hero">
      <div className="provider-reports-brand">
        <span className="provider-reports-brand-mark"><BarChart3 size={22}/></span>
        <div><p className="provider-reports-eyebrow">EVENTHUB ANALYTICS</p><h1 id="provider-reports-title">Reports &amp; Analytics</h1>
          <p>Business performance from your authorized EventHub records.</p></div>
      </div>
      <div className="provider-reports-hero-actions">
        <label className="provider-reports-range"><CalendarDays size={16}/><span className="sr-only">Report date range</span>
          <select value={range} onChange={(event) => chooseRange(event.target.value)} aria-label="Report date preset" disabled={exporting}>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="last7">Last 7 Days</option>
            <option value="last30">Last 30 Days</option>
            <option value="thisMonth">This Month</option>
            <option value="lastMonth">Last Month</option>
            <option value="thisYear">This Year</option>
            <option value="custom">Custom Date Range</option>
          </select>
        </label>
        <button type="button" className="provider-reports-hero-refresh" onClick={() => setReload((value) => value + 1)} disabled={loading || exporting} aria-label="Refresh reports"><RefreshCw size={16}/></button>
      </div>
    </header>

    <div className="provider-reports-toolbar">
      <div className="provider-reports-date-filters">
        <label>From<input type="date" aria-label="Report start date" value={dateFrom} max={dateTo} onChange={(event) => { setRange('custom'); setDateFrom(event.target.value); setPage(1); }} disabled={exporting}/></label>
        <label>To<input type="date" aria-label="Report end date" value={dateTo} min={dateFrom} onChange={(event) => { setRange('custom'); setDateTo(event.target.value); setPage(1); }} disabled={exporting}/></label>
        <label className="provider-reports-compare"><input type="checkbox" checked={compare} onChange={(event) => setCompare(event.target.checked)} disabled={exporting}/><span>Compare previous period</span></label>
      </div>
      <div className="provider-reports-export-actions">
        <button type="button" onClick={exportCsv} disabled={loading || exporting || !report}><Download size={15}/>{exporting ? 'Preparing…' : 'Export CSV'}</button>
        <button type="button" onClick={exportExcel} disabled={loading || exporting || !report}><FileSpreadsheet size={15}/>{exporting ? 'Preparing…' : 'Export Excel'}</button>
        <button type="button" onClick={exportPdf} disabled={loading || exporting || !report}><FileText size={15}/>{exporting ? 'Preparing…' : 'Export PDF'}</button>
        <button type="button" onClick={exportPdf} disabled={loading || exporting || !report}><Printer size={15}/>{exporting ? 'Preparing…' : 'Print Report'}</button>
      </div>
    </div>

    <details className="provider-reports-advanced-filters">
      <summary>Advanced filters</summary>
      <div className="provider-reports-filter-grid">
        {access.events && <>
          <label>Event category<select value={filters.eventCategory} onChange={(event) => updateFilter('eventCategory', event.target.value)} disabled={exporting}><option value="">All categories</option>{(report?.filters?.eventCategories || []).map((value) => <option value={value} key={value}>{value}</option>)}</select></label>
          <label>Event status<select value={filters.eventStatus} onChange={(event) => updateFilter('eventStatus', event.target.value)} disabled={exporting}><option value="">All statuses</option>{EVENT_STATUSES.map((value) => <option value={value} key={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>
          <label>Vendor<select value={filters.vendorId} onChange={(event) => updateFilter('vendorId', event.target.value)} disabled={exporting}><option value="">All vendors</option>{(report?.filters?.vendors || []).map((vendor) => <option value={vendor.id} key={vendor.id}>{vendor.name}</option>)}</select></label>
        </>}
        {access.services && <label>Service category<select value={filters.serviceCategoryId} onChange={(event) => updateFilter('serviceCategoryId', event.target.value)} disabled={exporting}><option value="">All categories</option>{(report?.filters?.serviceCategories || []).map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>}
        {access.bookings && <label>Booking status<select value={filters.bookingStatus} onChange={(event) => updateFilter('bookingStatus', event.target.value)} disabled={exporting}><option value="">All statuses</option>{BOOKING_STATUSES.map((value) => <option value={value} key={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>}
        {access.finance && <label>Payment status<select value={filters.paymentStatus} onChange={(event) => updateFilter('paymentStatus', event.target.value)} disabled={exporting}><option value="">All statuses</option>{PAYMENT_STATUSES.map((value) => <option value={value} key={value}>{value.replaceAll('_', ' ')}</option>)}</select></label>}
        {access.customers && <label>Customer<select value={filters.customerId} onChange={(event) => updateFilter('customerId', event.target.value)} disabled={exporting}><option value="">All customers</option>{(report?.filters?.customers || []).map((customer) => <option value={customer.id} key={customer.id}>{customer.label}</option>)}</select></label>}
        {access.products && <label>Product<select value={filters.productId} onChange={(event) => updateFilter('productId', event.target.value)} disabled={exporting}><option value="">All products</option>{(report?.filters?.products || []).map((product) => <option value={product.id} key={product.id}>{product.name}</option>)}</select></label>}
        <button type="button" className="provider-reports-clear-filters" onClick={clearFilters} disabled={exporting}>Clear filters</button>
      </div>
    </details>

    {notice && <p className="provider-reports-notice" role="status">{notice}</p>}
    {error && <div className="provider-reports-error" role="alert">{error}<button type="button" onClick={() => setReload((value) => value + 1)}>Retry</button></div>}
    {comparisonError && compare && <div className="provider-reports-comparison-note" role="status">Comparison unavailable: {comparisonError}</div>}

    <section className="provider-reports-summary" aria-label="Report summary">
      <SummaryCard icon={CalendarDays} label="Total Events" value={loading ? '…' : error ? '—' : access.events ? number(summary.totalEvents) : 'Restricted'} note={error ? 'Unavailable' : access.events ? `${number(summary.publishedEvents)} published` : 'Not authorized'}/>
      <SummaryCard icon={CheckCircle2} label="Total Services" value={loading ? '…' : error ? '—' : access.services ? number(summary.totalServices) : 'Restricted'} note={error ? 'Unavailable' : access.services ? `${number(summary.activeServices)} active` : 'Not authorized'}/>
      <SummaryCard icon={BarChart3} label="Total Bookings" value={loading ? '…' : error ? '—' : access.bookings ? number(summary.totalBookings) : 'Restricted'} note={error ? 'Unavailable' : access.bookings ? `${number(summary.confirmedBookings)} confirmed` : 'Not authorized'}/>
      <SummaryCard icon={UsersRound} label="Total Customers" value={loading ? '…' : error ? '—' : access.customers ? number(summary.totalCustomers) : 'Restricted'} note={error ? 'Unavailable' : access.customers ? `${number(summary.newCustomers)} new in range` : 'Not authorized'}/>
      <SummaryCard icon={TrendingUp} label="Net Revenue" value={loading ? '…' : error ? '—' : totalRevenue} note={error ? 'Unavailable' : access.finance ? 'Paid transactions, less successful refunds' : 'Not authorized'}/>
      <SummaryCard icon={CheckCircle2} label="Completed Bookings" value={loading ? '…' : error ? '—' : access.bookings ? number(summary.completedBookings) : 'Restricted'} note={error ? 'Unavailable' : 'Recorded completion status'}/>
      <SummaryCard icon={ShoppingBag} label="Pending Bookings" value={loading ? '…' : error ? '—' : access.bookings ? number(summary.pendingBookings) : 'Restricted'} note={error ? 'Unavailable' : 'Requested, under review, or quoted'}/>
      <SummaryCard icon={TrendingUp} label="Booking Success Rate" value={loading ? '…' : error ? '—' : access.bookings ? `${Number(summary.bookingSuccessRate || 0).toFixed(1)}%` : 'Restricted'} note={error ? 'Unavailable' : 'Accepted through completed'}/>
    </section>
    {compare && comparison && <p className="provider-reports-comparison-note" role="status">
      Previous period ({dateLabel(comparison.range?.from, { month: 'short', day: 'numeric' })} – {dateLabel(comparison.range?.to, { month: 'short', day: 'numeric' })}):
      {access.bookings ? ` ${number(comparison.summary?.totalBookings)} bookings` : ''}
      {access.events ? ` · ${number(comparison.summary?.totalEvents)} events` : ''}
    </p>}

    {report && <nav className="provider-reports-tabs" aria-label="Report sections">
      <button type="button" className={section === 'overview' ? 'active' : ''} aria-current={section === 'overview' ? 'page' : undefined} onClick={() => { setSection('overview'); setPage(1); }} disabled={exporting}><LayoutDashboard size={16}/>Overview</button>
      {visibleSections.map(([id, label, Icon]) => <button type="button" className={section === id ? 'active' : ''} aria-current={section === id ? 'page' : undefined} key={id} onClick={() => { setSection(id); setPage(1); }} disabled={exporting}><Icon size={16}/>{label}</button>)}
    </nav>}

    {loading && <LoadingState/>}
    {!loading && report && section === 'overview' && <div className="provider-reports-content">
      <div className="provider-reports-overview-grid">
        {access.events && <LinePanel title="Event performance" rows={details.eventPerformance} dataKey="events" name="Events" color={CHART_COLORS[0]}/>}
        {access.bookings && <LinePanel title="Monthly booking trend" rows={details.bookingTrend} dataKey="bookings" name="Bookings" color={CHART_COLORS[1]}/>}
        {access.customers && <LinePanel title="Customer growth" rows={details.customerGrowth} dataKey="customers" name="New customers" color={CHART_COLORS[2]}/>}
        {access.finance && <section className="provider-reports-panel">
          <div className="provider-reports-panel-heading"><h2>Revenue analytics</h2><span>{financeRows.length > 1 ? 'Values shown by currency' : ''}</span></div>
          {revenueChart.rows.length ? <div className="provider-reports-chart"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={revenueChart.rows} margin={{ top: 10, right: 10, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="var(--theme-border)" vertical={false}/><XAxis dataKey="period" tickFormatter={dateLabel} minTickGap={24} tick={{ fontSize: 10, fill: 'var(--theme-muted)' }}/><YAxis width={48} tick={{ fontSize: 10, fill: 'var(--theme-muted)' }}/>
              <Tooltip labelFormatter={dateLabel} formatter={(value, currency) => [money(value, currency), currency]}/>
              {revenueChart.currencies.map((currency, index) => <Line key={currency} type="monotone" dataKey={currency} name={currency} stroke={CHART_COLORS[index % CHART_COLORS.length]} strokeWidth={2.5} dot={false}/>)}
            </LineChart>
          </ResponsiveContainer></div> : <EmptyState>No paid revenue in this date range.</EmptyState>}
        </section>}
        {access.services && <section className="provider-reports-panel">
          <div className="provider-reports-panel-heading"><h2>Service performance</h2></div>
          {details.servicePerformance?.length ? <div className="provider-reports-chart"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={details.servicePerformance} margin={{ top: 10, right: 10, left: 0, bottom: 4 }}>
              <CartesianGrid stroke="var(--theme-border)" vertical={false}/><XAxis dataKey="service" tick={{ fontSize: 10, fill: 'var(--theme-muted)' }} interval={0} angle={-15} textAnchor="end" height={55}/><YAxis allowDecimals={false} width={34} tick={{ fontSize: 10, fill: 'var(--theme-muted)' }}/><Tooltip/>
              <Bar dataKey="bookings" name="Bookings" fill={CHART_COLORS[0]} radius={[5, 5, 0, 0]}/>
            </BarChart>
          </ResponsiveContainer></div> : <EmptyState>No service bookings in this range.</EmptyState>}
        </section>}
        {access.bookings && <section className="provider-reports-panel">
          <div className="provider-reports-panel-heading"><h2>Booking status distribution</h2></div>
          <StatusChart rows={details.bookingStatus}/>
          {statusData.length > 0 && <ul className="provider-reports-status-list">{statusData.map((item, index) => <li key={item.status}><i style={{ backgroundColor: CHART_COLORS[index % CHART_COLORS.length] }}/><span>{item.status}</span><b>{item.count}</b></li>)}</ul>}
        </section>}
      </div>
      <div className="provider-reports-panel provider-reports-activity">
        <div className="provider-reports-panel-heading"><div><h2>Recent business activity</h2><p>Customer details are intentionally omitted from this analytics view.</p></div></div>
        {details.recentActivity?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Activity</th><th>Service or event</th><th>Status</th><th>Date</th></tr></thead><tbody>
          {details.recentActivity.map((item, index) => <tr key={`${item.type}-${item.createdAt}-${index}`}><td>{item.type}</td><td>{item.description}</td><td><span className="provider-reports-status">{String(item.status).replaceAll('_', ' ')}</span></td><td>{dateLabel(item.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</td></tr>)}
        </tbody></table></div> : <EmptyState>No business activity in this date range.</EmptyState>}
      </div>
    </div>}

    {!loading && report && section === 'events' && <div className="provider-reports-content">
      <section className="provider-reports-section-summary">
        <article><span>Events created</span><strong>{number(summary.totalEvents)}</strong></article>
        <article><span>Published events</span><strong>{number(summary.publishedEvents)}</strong></article>
        <article><span>Draft events</span><strong>{number(summary.draftEvents)}</strong></article>
        <article><span>Completed events</span><strong>{number(summary.completedEvents)}</strong></article>
        <article><span>Registrations</span><strong>{number(summary.eventRegistrations)}</strong></article>
        <article><span>Attendance</span><strong>{number(summary.eventAttendance)}</strong></article>
      </section>
      <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Event performance &amp; attendance</h2><p>Attendance is RSVP attendance plus checked-in ticket bookings. Capacity utilization uses recorded capacity.</p></div></div>
        {details.rows?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Event</th><th>Category</th><th>Date</th><th>Status</th><th>Registrations</th><th>Attendance</th><th>Capacity utilization</th><th>Bookings</th></tr></thead><tbody>
          {details.rows.map((row) => <tr key={row.id}><td><strong>{row.title}</strong></td><td>{row.category || '—'}</td><td>{dateLabel(row.startDate)}</td><td>{row.status}</td><td>{number(row.registrations)}</td><td>{number(row.attendance)}</td><td>{row.capacity ? `${Math.round((row.attendance / row.capacity) * 100)}%` : 'Not set'}</td><td>{number(row.bookings)}</td></tr>)}
        </tbody></table></div> : <EmptyState>No event records match these filters.</EmptyState>}
        <div className="provider-reports-pagination"><span>{number(report.pagination?.total || 0)} events</span><button type="button" disabled={page <= 1 || loading || exporting} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page >= pageCount || loading || exporting} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      </section>
      <section className="provider-reports-panel">
        <div className="provider-reports-panel-heading"><h2>Event categories</h2></div>
        {details.categories?.length ? <div className="provider-reports-simple-list">{details.categories.map((row) => <article key={row.category}><span>{row.category || 'Uncategorized'}</span><strong>{number(row.events)}</strong></article>)}</div> : <EmptyState>No event category data.</EmptyState>}
      </section>
      <section className="provider-reports-panel">
        <div className="provider-reports-panel-heading"><div><h2>Vendor performance</h2><p>Vendors are limited to bookings attached to your own events.</p></div></div>
        {details.vendorPerformance?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Vendor</th><th>Bookings</th><th>Confirmed / completed</th></tr></thead><tbody>
          {details.vendorPerformance.map((row) => <tr key={row.id}><td><strong>{row.vendor}</strong></td><td>{number(row.bookings)}</td><td>{number(row.confirmedBookings)}</td></tr>)}
          </tbody></table></div> : <EmptyState>No vendor bookings match these filters.</EmptyState>}
      </section>
    </div>}

    {!loading && report && section === 'services' && <div className="provider-reports-content">
      <section className="provider-reports-section-summary">
        <article><span>Total services</span><strong>{number(summary.totalServices)}</strong></article>
        <article><span>Active services</span><strong>{number(summary.activeServices)}</strong></article>
        <article><span>Most requested</span><strong>{details.rows?.[0]?.service || '—'}</strong></article>
        <article><span>Service bookings</span><strong>{number((details.rows || []).reduce((total, row) => total + row.bookings, 0))}</strong></article>
      </section>
      <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Service performance</h2><p>Quoted booking values and net paid revenue are shown separately.</p></div></div>
        {details.rows?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Service</th><th>Category</th><th>Status</th><th>Bookings</th><th>Confirmed</th><th>Quoted value by currency</th><th>Net revenue by currency</th></tr></thead><tbody>
          {details.rows.map((row) => <tr key={row.id}><td><strong>{row.service}</strong></td><td>{row.category}</td><td>{row.status}</td><td>{number(row.bookings)}</td><td>{number(row.confirmedBookings)}</td><td>{currencyBreakdown(row.amountsByCurrency, 'quotedValue')}</td><td>{currencyBreakdown(row.amountsByCurrency, 'revenue')}</td></tr>)}
        </tbody></table></div> : <EmptyState>No service performance records match these filters.</EmptyState>}
        <div className="provider-reports-pagination"><span>{number(report.pagination?.total || 0)} services</span><button type="button" disabled={page <= 1 || loading || exporting} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page >= pageCount || loading || exporting} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      </section>
      <section className="provider-reports-panel">
        <div className="provider-reports-panel-heading"><div><h2>Service availability</h2><p>Recorded provider availability dates in the selected range.</p></div></div>
        {details.availability?.length ? <div className="provider-reports-simple-list">{details.availability.map((item) => <article key={item.status}><span>{item.status}</span><strong>{number(item.dates)} dates</strong></article>)}</div> : <EmptyState>No service availability dates were recorded in this range.</EmptyState>}
      </section>
      {reviewPermission && <section className="provider-reports-panel">
        <div className="provider-reports-panel-heading"><div><h2>Customer reviews</h2><p>Published review summaries from your provider profile.</p></div><button type="button" onClick={() => navigateTo('services', 'reviews')} disabled={exporting}>Manage reviews</button></div>
        {reviewError && <p className="provider-reports-error" role="alert">{reviewError}</p>}
        {reviewLoading ? <LoadingState/> : reviewSummary ? reviewSummary.count ? <div className="provider-reports-review-summary">
          <strong>{reviewSummary.average.toFixed(1)}<small> / 5</small></strong><span>{reviewSummary.count} published reviews</span>
          <div>{reviewSummary.ratingCounts.map((item) => <span key={item.rating}>{item.rating} stars <b>{item.count}</b></span>)}</div>
        </div> : <EmptyState>No published customer reviews.</EmptyState> : null}
      </section>}
    </div>}

    {!loading && report && section === 'bookings' && <div className="provider-reports-content">
      <section className="provider-reports-section-summary">
        <article><span>Total bookings</span><strong>{number(summary.totalBookings)}</strong></article>
        <article><span>Pending</span><strong>{number(summary.pendingBookings)}</strong></article>
        <article><span>Confirmed</span><strong>{number(summary.confirmedBookings)}</strong></article>
        <article><span>Completed</span><strong>{number(summary.completedBookings)}</strong></article>
        <article><span>Success rate</span><strong>{Number(summary.bookingSuccessRate || 0).toFixed(1)}%</strong></article>
      </section>
      <div className="provider-reports-overview-grid">
        <LinePanel title="Booking trends" rows={details.trend} dataKey="bookings" name="Bookings"/>
        <section className="provider-reports-panel"><div className="provider-reports-panel-heading"><h2>Booking outcomes</h2></div><StatusChart rows={details.statusDistribution}/></section>
      </div>
      <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Booking activity</h2><p>Customer names and contact details are excluded.</p></div></div>
        {details.rows?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Date</th><th>Event</th><th>Service</th><th>Status</th><th>Quoted value</th><th>Currency</th></tr></thead><tbody>
          {details.rows.map((row) => <tr key={row.id}><td>{dateLabel(row.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td>{row.event}</td><td>{row.service}</td><td>{row.status}</td><td>{money(row.amount, row.currency)}</td><td>{row.currency}</td></tr>)}
        </tbody></table></div> : <EmptyState>No booking records match these filters.</EmptyState>}
        <div className="provider-reports-pagination"><span>{number(report.pagination?.total || 0)} bookings</span><button type="button" disabled={page <= 1 || loading || exporting} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page >= pageCount || loading || exporting} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      </section>
    </div>}

    {!loading && report && section === 'customers' && <div className="provider-reports-content">
      <section className="provider-reports-section-summary">
        <article><span>Total customers</span><strong>{number(details.summary?.totalCustomers)}</strong></article>
        <article><span>New customers</span><strong>{number(details.summary?.newCustomers)}</strong></article>
        <article><span>Active customers</span><strong>{number(details.summary?.activeCustomers)}</strong></article>
        <article><span>Repeat customers</span><strong>{number(details.summary?.repeatCustomers)}</strong></article>
        <article><span>Repeat customer rate</span><strong>{details.summary?.totalCustomers ? `${(100 * details.summary.repeatCustomers / details.summary.totalCustomers).toFixed(1)}%` : '0.0%'}</strong></article>
      </section>
      <div className="provider-reports-overview-grid">
        <LinePanel title="Customer growth" rows={details.growth} dataKey="customers" name="Customers" color={CHART_COLORS[1]}/>
        <section className="provider-reports-panel"><div className="provider-reports-panel-heading"><h2>Customer privacy</h2></div><div className="provider-reports-privacy-note">This report uses provider-scoped customer activity. Names, email addresses, phone numbers, and payment references are not displayed or included in exports.</div></section>
      </div>
      <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Customer booking activity</h2><p>Repeat customer rate counts customers with more than one booking in this range.</p></div></div>
        {details.rows?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Customer</th><th>Bookings</th><th>Last booking</th></tr></thead><tbody>
          {details.rows.map((row) => <tr key={row.label}><td>{row.label}</td><td>{number(row.bookings)}</td><td>{dateLabel(row.lastBooking, { month: 'short', day: 'numeric', year: 'numeric' })}</td></tr>)}
        </tbody></table></div> : <EmptyState>No customer activity in this date range.</EmptyState>}
        <div className="provider-reports-pagination"><span>{number(report.pagination?.total || 0)} customers</span><button type="button" disabled={page <= 1 || loading || exporting} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page >= pageCount || loading || exporting} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      </section>
    </div>}

    {!loading && report && section === 'finance' && <div className="provider-reports-content">
      <div className="provider-reports-section-summary">
        {(details.byCurrency || []).map((row) => <article key={row.currency}><span>Net revenue · {row.currency}</span><strong>{money(row.netRevenue, row.currency)}</strong><small>Gross {money(row.grossRevenue, row.currency)} · Refunds {money(row.refunds, row.currency)}</small></article>)}
      </div>
      {details.byCurrency?.length ? <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Financial summary</h2><p>Net earnings follow the existing payment rule: successful payments less succeeded refunds.</p></div></div>
        <div className="provider-reports-table-wrap"><table><thead><tr><th>Currency</th><th>Gross revenue</th><th>Net revenue</th><th>Successful payments</th><th>Pending</th><th>Failed</th><th>Refunds</th></tr></thead><tbody>
          {details.byCurrency.map((row) => <tr key={row.currency}><td><strong>{row.currency}</strong></td><td>{money(row.grossRevenue, row.currency)}</td><td>{money(row.netRevenue, row.currency)}</td><td>{number(row.successfulPayments)}</td><td>{number(row.pendingPayments)}</td><td>{number(row.failedPayments)}</td><td>{money(row.refunds, row.currency)}</td></tr>)}
        </tbody></table></div>
        {!details.byCurrency.length && <EmptyState>No payment records match these filters.</EmptyState>}
      </section> : <EmptyState>No financial records match these filters.</EmptyState>}
      <div className="provider-reports-overview-grid">
        <section className="provider-reports-panel">
          <div className="provider-reports-panel-heading"><h2>Payment status</h2></div>
          {details.paymentStatuses?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Status</th><th>Currency</th><th>Transactions</th><th>Amount</th></tr></thead><tbody>
            {details.paymentStatuses.map((row) => <tr key={`${row.currency}-${row.status}`}><td>{row.status.replaceAll('_', ' ')}</td><td>{row.currency}</td><td>{number(row.count)}</td><td>{money(row.amount, row.currency)}</td></tr>)}
          </tbody></table></div> : <EmptyState>No payment status records in this range.</EmptyState>}
        </section>
        <section className="provider-reports-panel">
          <div className="provider-reports-panel-heading"><h2>Refund status</h2></div>
          {details.refundStatuses?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Status</th><th>Currency</th><th>Refunds</th><th>Amount</th></tr></thead><tbody>
            {details.refundStatuses.map((row) => <tr key={`${row.currency}-${row.status}`}><td>{row.status}</td><td>{row.currency}</td><td>{number(row.count)}</td><td>{money(row.amount, row.currency)}</td></tr>)}
          </tbody></table></div> : <EmptyState>No refund requests in this range.</EmptyState>}
        </section>
      </div>
      <section className="provider-reports-finance-notes">
        <article><strong>Commissions</strong><span>{details.commissionsConfigured ? 'Recorded in the existing ledger.' : 'No commission ledger is configured.'}</span></article>
        <article><strong>Payouts</strong><span>{details.payoutsConfigured ? 'Payout history is available.' : 'No payout ledger is configured.'}</span></article>
      </section>
    </div>}

    {!loading && report && section === 'products' && <div className="provider-reports-content">
      <section className="provider-reports-section-summary">
        <article><span>Total products</span><strong>{number(summary.totalProducts)}</strong></article>
        <article><span>Product orders</span><strong>{number(summary.productOrders)}</strong></article>
        <article><span>Product requests</span><strong>{number(summary.productRequests)}</strong></article>
      </section>
      <div className="provider-reports-overview-grid">
        <section className="provider-reports-panel"><div className="provider-reports-panel-heading"><h2>Product order outcomes</h2></div><StatusChart rows={statusRows(details.orderStatuses || [])}/></section>
        <section className="provider-reports-panel"><div className="provider-reports-panel-heading"><h2>Product request outcomes</h2></div><StatusChart rows={statusRows(details.requestStatuses || [])}/></section>
      </div>
      <section className="provider-reports-panel provider-reports-tab-content">
        <div className="provider-reports-panel-heading"><div><h2>Product performance</h2><p>Order value uses recorded product order-line subtotals.</p></div><button type="button" onClick={() => navigateTo('services', 'products')} disabled={exporting}>Manage products</button></div>
        {details.rows?.length ? <div className="provider-reports-table-wrap"><table><thead><tr><th>Product</th><th>Category</th><th>Status</th><th>Orders</th><th>Quantity</th><th>Order value</th></tr></thead><tbody>
          {details.rows.map((row) => <tr key={row.id}><td><strong>{row.product}</strong></td><td>{row.category}</td><td>{row.status}</td><td>{number(row.orders)}</td><td>{number(row.quantity)}</td><td>{money(row.orderValue)}</td></tr>)}
        </tbody></table></div> : <EmptyState>No product records match these filters.</EmptyState>}
        <div className="provider-reports-pagination"><span>{number(report.pagination?.total || 0)} products</span><button type="button" disabled={page <= 1 || loading || exporting} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page >= pageCount || loading || exporting} onClick={() => setPage((value) => value + 1)}>Next</button></div>
      </section>
    </div>}

    {report && <footer className="provider-reports-footnote">EventHub · {sectionName} · {dateRangeLabel} · Generated {new Date().toLocaleDateString()}</footer>}
  </section>;
}
