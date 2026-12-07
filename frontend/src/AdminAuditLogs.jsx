import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ChevronLeft, ChevronRight, Copy, Download, Filter,
  LogIn, RefreshCw, Search, ShieldAlert, SlidersHorizontal, UserRound, X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import './adminAuditLogs.css';

const emptyFilters = {
  q: '', actor: '', action: '', module: '', entityType: '', entityId: '',
  requestId: '', severity: '', outcome: '',
  dateFrom: '', dateTo: '',
};

const quickFilters = [
  { id: 'all', label: 'All' },
  { id: 'security', label: 'Security' },
  { id: 'changes', label: 'Changes' },
  { id: 'logins', label: 'Logins' },
  { id: 'failures', label: 'Failures' },
  { id: 'mine', label: 'My activity' },
];

function errorText(error) {
  return error.response?.data?.error || error.message || 'The audit records could not be loaded.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'medium',
  }).format(date);
}

function relativeTime(value) {
  if (!value) return 'Unknown time';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const ranges = [[60, 'second'], [60, 'minute'], [24, 'hour'], [7, 'day'], [5, 'week'], [12, 'month'], [Number.POSITIVE_INFINITY, 'year']];
  let count = seconds;
  let unit = 'second';
  for (const [divisor, nextUnit] of ranges) {
    unit = nextUnit;
    if (Math.abs(count) < divisor) break;
    count = Math.round(count / divisor);
  }
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(count, unit);
}

function label(value) {
  return String(value || 'unknown').replaceAll('_', ' ').replaceAll('.', ' · ');
}

function actionSentence(row) {
  const action = String(row.action || '');
  if (/auth.*login|login.*success/i.test(action)) return 'Administrator signed in';
  if (/logout/i.test(action)) return 'Administrator signed out';
  if (/role.*removed|role.*changed/i.test(action)) return `Changed a role on ${row.entity_type || 'account'}${row.entity_id ? ` #${row.entity_id}` : ''}`;
  if (/permission/i.test(action)) return `Changed permissions${row.entity_id ? ` for #${row.entity_id}` : ''}`;
  if (/settings/i.test(action)) return 'Updated system settings';
  if (/password/i.test(action)) return 'Changed an administrator password';
  if (/post.*deleted|delete.*post/i.test(action)) return `Deleted Post${row.entity_id ? ` #${row.entity_id}` : ''}`;
  if (/post/i.test(action) && /created|published/i.test(action)) return `Updated Post${row.entity_id ? ` #${row.entity_id}` : ''}`;
  if (/user.*created|created.*user/i.test(action)) return `Created User${row.entity_id ? ` #${row.entity_id}` : ''}`;
  if (/audit.*export/i.test(action)) return 'Exported filtered audit logs';
  return `${label(action)}${row.entity_id ? ` · ${label(row.entity_type)} #${row.entity_id}` : ''}`;
}

function dateGroup(value) {
  if (!value) return 'Unknown date';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  const today = new Date();
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const delta = Math.round((startToday - start) / 86400000);
  if (delta === 0) return 'Today';
  if (delta === 1) return 'Yesterday';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(date);
}

function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  const filters = { ...emptyFilters };
  Object.keys(filters).forEach((key) => {
    const paramKey = key === 'dateFrom' ? 'from' : key === 'dateTo' ? 'to' : key;
    filters[key] = params.get(paramKey) || '';
  });
  return {
    filters,
    page: Math.max(1, Number(params.get('page') || 1)),
    pageSize: [10, 25, 50, 100].includes(Number(params.get('pageSize'))) ? Number(params.get('pageSize')) : 20,
    sortBy: ['created_at', 'action', 'actor_name', 'entity_type', 'severity'].includes(params.get('sortBy')) ? params.get('sortBy') : 'created_at',
    sortDirection: params.get('sortDirection') === 'asc' ? 'asc' : 'desc',
    quick: params.get('quick') || 'all',
  };
}

export default function AdminAuditLogs() {
  const initialUrl = useMemo(readUrlState, []);
  const [filters, setFilters] = useState(initialUrl.filters);
  const [debouncedQuery, setDebouncedQuery] = useState(initialUrl.filters.q);
  const [quick, setQuick] = useState(initialUrl.quick);
  const [range, setRange] = useState(initialUrl.filters.dateFrom || initialUrl.filters.dateTo ? 'custom' : '7');
  const [page, setPage] = useState(initialUrl.page);
  const [pageSize, setPageSize] = useState(initialUrl.pageSize);
  const [sortBy, setSortBy] = useState(initialUrl.sortBy);
  const [sortDirection, setSortDirection] = useState(initialUrl.sortDirection);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [density, setDensity] = useState('comfortable');
  const [hideRoutine, setHideRoutine] = useState(true);
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState({ page: initialUrl.page, pageSize: initialUrl.pageSize, total: 0 });
  const [options, setOptions] = useState({ actions: [], modules: [], entityTypes: [], actors: [], canExport: false });
  const [summary, setSummary] = useState({ total_events: 0, failed_events: 0, security_events: 0, active_administrators: 0 });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [drawerRow, setDrawerRow] = useState(null);
  const [drawerDetails, setDrawerDetails] = useState(null);
  const drawerRef = useRef(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedQuery(filters.q), 300);
    return () => window.clearTimeout(timeout);
  }, [filters.q]);

  const effectiveFilters = useMemo(() => {
    const result = { ...filters, q: debouncedQuery };
    if (quick === 'failures') result.outcome = 'failure';
    if (quick === 'logins') result.action = 'auth.login';
    if (quick === 'mine') result.actor = 'mine';
    if (quick === 'security') result.severity = result.severity || 'warning';
    if (quick === 'changes') result.module = result.module || '';
    return result;
  }, [filters, debouncedQuery, quick]);

  const load = useCallback(async (nextPage = page) => {
    setLoading(true);
    setError('');
    try {
      const params = {
        page: nextPage, pageSize, sortBy, sortDirection,
        ...Object.fromEntries(Object.entries(effectiveFilters).filter(([, value]) => value !== '')),
      };
      const [listResult, summaryResult] = await Promise.all([
        apiClient.get('/admin/audit-logs', { params }),
        apiClient.get('/admin/audit-logs/summary', {
          params: {
            ...(effectiveFilters.dateFrom ? { from: effectiveFilters.dateFrom } : {}),
            ...(effectiveFilters.dateTo ? { to: effectiveFilters.dateTo } : {}),
          },
        }),
      ]);
      setRows(listResult.data.data || []);
      setPagination(listResult.data.pagination || { page: nextPage, pageSize, total: 0 });
      setSummary(summaryResult.data.data || summaryResult.data);
    } catch (issue) {
      setError(errorText(issue));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [effectiveFilters, page, pageSize, sortBy, sortDirection]);

  useEffect(() => { void load(page); }, [load]);

  useEffect(() => {
    apiClient.get('/admin/audit-logs/filters')
      .then(({ data }) => setOptions((current) => ({ ...current, ...data.data })))
      .catch(() => {});
    apiClient.get('/admin/audit-logs/options')
      .then(({ data }) => setOptions((current) => ({ ...current, ...data.data })))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (!value) return;
      params.set(key === 'dateFrom' ? 'from' : key === 'dateTo' ? 'to' : key, value);
    });
    if (quick !== 'all') params.set('quick', quick);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    params.set('sortBy', sortBy);
    params.set('sortDirection', sortDirection);
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  }, [filters, quick, page, pageSize, sortBy, sortDirection]);

  useEffect(() => {
    if (!drawerRow) return undefined;
    const previous = document.activeElement;
    drawerRef.current?.focus();
    const handleKey = (event) => {
      if (event.key === 'Escape') setDrawerRow(null);
      if (event.key === 'Tab' && drawerRef.current) {
        const controls = drawerRef.current.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])');
        if (!controls.length) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventEffect?.(); event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
      previous?.focus?.();
    };
  }, [drawerRow]);

  function updateFilter(key, value) {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function submitSearch(event) {
    event.preventDefault();
    setPage(1);
    setDebouncedQuery(filters.q);
  }

  function clearFilters() {
    setFilters(emptyFilters);
    setQuick('all');
    setRange('7');
    setPage(1);
  }

  function setQuickRange(value) {
    setRange(value);
    if (value === 'today') {
      const today = new Date().toISOString().slice(0, 10);
      setFilters((current) => ({ ...current, dateFrom: today, dateTo: today }));
    } else if (/^\d+$/.test(value)) {
      const today = new Date();
      const start = new Date(today.getTime() - (Number(value) - 1) * 86400000);
      setFilters((current) => ({
        ...current,
        dateFrom: start.toISOString().slice(0, 10),
        dateTo: today.toISOString().slice(0, 10),
      }));
    } else {
      setAdvancedOpen(true);
    }
  }

  async function openDrawer(row) {
    setDrawerRow(row);
    setDrawerDetails(row);
    try {
      const { data } = await apiClient.get(`/admin/audit-logs/${row.id}`);
      setDrawerDetails(data.data || row);
    } catch (issue) {
      setDrawerDetails({ ...row, detailError: errorText(issue) });
    }
  }

  async function exportLogs() {
    setExporting(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/audit-logs/export.csv', {
        params: {
          sortBy, sortDirection,
          ...Object.fromEntries(Object.entries(effectiveFilters).filter(([, value]) => value !== '')),
        },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'audit-logs.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setExporting(false);
    }
  }

  const activeFilterCount = Object.entries(filters).filter(([, value]) => value !== '').length;
  const activeFilterChips = Object.entries(filters).filter(([, value]) => value !== '');
  const visibleRows = useMemo(() => {
    if (!hideRoutine || !['security', 'changes'].includes(quick)) return rows;
    return rows.filter((row) => !/(auth\.login|auth\.logout)/i.test(row.action));
  }, [hideRoutine, quick, rows]);
  const groupedRows = visibleRows;

  function copyText(value) {
    navigator.clipboard?.writeText(String(value || '')).catch(() => {});
  }

  return (
    <section className="page admin-audit-logs">
      <header className="admin-audit-header">
        <div>
          <p className="eyebrow">Administrator Dashboard</p>
          <h2>Audit Logs</h2>
          <p className="muted">A read-only history of administrative and security-sensitive changes.</p>
        </div>
        <div className="admin-audit-header-actions">
          <button className="button secondary" type="button" disabled={loading} onClick={() => void load(page)}><RefreshCw size={16}/> Refresh</button>
          {options.canExport && <button className="button" type="button" disabled={exporting || loading} onClick={exportLogs}><Download size={16}/> {exporting ? 'Preparing…' : 'Export CSV'}</button>}
        </div>
      </header>

      <div className="admin-audit-notice"><ShieldAlert size={18}/><span>Audit records are generated by the server and cannot be changed or deleted from this screen. Sensitive credential fields are excluded from metadata.</span></div>
      {error && <div className="alert error" role="alert">{error}</div>}

      <div className="admin-audit-summary">
        {[
          ['Total events', summary.total_events, 'all', 'total'],
          ['Failed or denied', summary.failed_events, 'failures', 'failure'],
          ['Security-sensitive', summary.security_events, 'security', 'security'],
          ['Active administrators', summary.active_administrators, 'all', 'actors'],
        ].map(([title, value, targetQuick, kind]) => (
          <button type="button" className={`admin-audit-summary-card tone-${kind}`} key={title} onClick={() => setQuick(targetQuick)}>
            <span>{title}</span><strong>{Number(value || 0).toLocaleString()}</strong>
          </button>
        ))}
      </div>

      <div className="admin-audit-toolbar">
        <div className="admin-audit-quick">
          {quickFilters.map((item) => <button type="button" className={quick === item.id ? 'is-active' : ''} key={item.id} onClick={() => { setQuick(item.id); setPage(1); }}>{item.label}</button>)}
        </div>
        <div className="admin-audit-range">
          {[['today', 'Today'], ['7', '7 days'], ['30', '30 days']].map(([value, labelText]) => (
            <button type="button" className={range === value ? 'is-active' : ''} key={value} onClick={() => setQuickRange(value)}>{labelText}</button>
          ))}
          <button type="button" className={range === 'custom' ? 'is-active' : ''} onClick={() => setQuickRange('custom')}>Custom</button>
        </div>
      </div>

      <form className="admin-audit-search-row" onSubmit={submitSearch}>
        <label className="admin-audit-search"><span className="sr-only">Search all audit fields</span><input type="search" value={filters.q} maxLength={120} onChange={(event) => updateFilter('q', event.target.value)} placeholder="Search all audit fields"/></label>
        <button className="button admin-audit-search-button" type="submit"><Search size={16}/> Search</button>
        <button className="button secondary" type="button" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((open) => !open)}><SlidersHorizontal size={16}/> Filters {activeFilterCount > 0 && <span className="admin-audit-filter-count">{activeFilterCount}</span>}</button>
      </form>

      {activeFilterChips.length > 0 && (
        <div className="admin-audit-active-filters">
          {activeFilterChips.map(([key, value]) => <button type="button" key={key} onClick={() => updateFilter(key, '')}>{key.replace('dateFrom', 'From').replace('dateTo', 'To')}: {value}<X size={13}/></button>)}
          <button type="button" className="admin-audit-clear" onClick={clearFilters}>Clear filters</button>
        </div>
      )}

      {advancedOpen && (
        <form className="admin-audit-advanced" onSubmit={(event) => event.preventEvent?.() || event.preventDefault()}>
          <label><span>Actor</span><input value={filters.actor} onChange={(event) => updateFilter('actor', event.target.value)} placeholder="Name or actor ID"/></label>
          <label><span>Action</span><select value={filters.action} onChange={(event) => updateFilter('action', event.target.value)}><option value="">All actions</option>{options.actions.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
          <label><span>Module</span><select value={filters.module} onChange={(event) => updateFilter('module', event.target.value)}><option value="">All modules</option>{options.modules.map((value) => <option key={value} value={value}>{label(value)}</option>)}</select></label>
          <label><span>Entity type</span><input value={filters.entityType} onChange={(event) => updateFilter('entityType', event.target.value)} placeholder="e.g. booking"/></label>
          <label><span>Entity ID</span><input value={filters.entityId} onChange={(event) => updateFilter('entityId', event.target.value)} /></label>
          <label><span>Request ID</span><input value={filters.requestId} onChange={(event) => updateFilter('requestId', event.target.value)} /></label>
          <label><span>Severity</span><select value={filters.severity} onChange={(event) => updateFilter('severity', event.target.value)}><option value="">All severities</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></select></label>
          <label><span>Outcome</span><select value={filters.outcome} onChange={(event) => updateFilter('outcome', event.target.value)}><option value="">All outcomes</option><option value="success">Success</option><option value="failure">Failure</option></select></label>
          <label><span>From date</span><input type="date" value={filters.dateFrom} onChange={(event) => { setRange('custom'); updateFilter('dateFrom', event.target.value); }}/></label>
          <label><span>To date</span><input type="date" value={filters.dateTo} onChange={(event) => { setRange('custom'); updateFilter('dateTo', event.target.value); }}/></label>
        </form>
      )}

      <div className="admin-audit-results-heading">
        <h2>Audit history</h2>
        <span aria-live="polite">{pagination.total.toLocaleString()} records</span>
        {['security', 'changes'].includes(quick) && <label className="admin-audit-routine-toggle"><input type="checkbox" checked={hideRoutine} onChange={(event) => setHideRoutine(event.target.checked)}/> Hide routine login/logout events</label>}
      </div>

      <div className="admin-audit-result-toolbar">
        <label><span>Sort by</span><select value={sortBy} onChange={(event) => { setSortBy(event.target.value); setPage(1); }}><option value="created_at">Time</option><option value="actor_name">Actor</option><option value="module">Module</option><option value="severity">Severity</option></select></label>
        <label><span>Direction</span><select value={sortDirection} onChange={(event) => { setSortDirection(event.target.value); setPage(1); }}><option value="desc">Newest / descending</option><option value="asc">Oldest / ascending</option></select></label>
        <label><span>Rows per page</span><select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}><option value="10">10</option><option value="25">25</option><option value="50">50</option><option value="100">100</option></select></label>
        <div className="admin-audit-density" aria-label="Table density"><button type="button" className={density === 'comfortable' ? 'is-active' : ''} onClick={() => setDensity('comfortable')}>Comfortable</button><button type="button" className={density === 'compact' ? 'is-active' : ''} onClick={() => setDensity('compact')}>Compact</button></div>
      </div>

      <div className={`admin-audit-table-wrap density-${density}`}>
        {loading ? <div className="admin-audit-state" role="status">Loading audit records…</div> : visibleRows.length === 0 ? (
          <div className="admin-audit-state">No audit records match your filters.<button type="button" className="button secondary" onClick={clearFilters}>Clear filters</button></div>
        ) : (
          <table className="admin-audit-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Event</th><th className="target-column">Target</th><th>Severity</th><th>Outcome</th><th>Details</th></tr></thead>
            <tbody>
              {groupedRows.map((row) => {
                const previous = groupedRows[groupedRows.indexOf(row) - 1];
                const showGroup = previous ? dateGroup(previous.created_at) !== dateGroup(row.created_at) : true;
                return [
                  showGroup && <tr className="admin-audit-date-row" key={`date-${row.id}`}><td colSpan="7">{dateGroup(row.created_at)}</td></tr>,
                  <tr
                    key={row.id}
                    className={`admin-audit-row severity-${row.severity} outcome-${row.outcome}`}
                    tabIndex="0"
                    onKeyDown={(event) => { if (event.key === 'Enter') openDrawer(row); }}
                    onClick={() => openDrawer(row)}
                  >
                    <td data-label="Time"><time title={formatDate(row.created_at)} dateTime={row.created_at}>{relativeTime(row.created_at)}</time></td>
                    <td data-label="Actor"><div className="admin-audit-actor"><span className="admin-audit-avatar">{(row.actor_name || 'System').split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()}</span><div><strong>{row.actor_name || 'System'}</strong><small>{row.actor_role || 'Administrator'} · #{row.actor_id || 'system'}</small></div></div></td>
                    <td data-label="Event"><div className="admin-audit-event"><strong>{actionSentence(row)}</strong><small>{row.action}</small></div></td>
                    <td data-label="Target" className="target-column">{row.entity_type && (!row.entity_id || row.entity_id !== String(row.actor_id)) ? <span className="admin-audit-target">{label(row.entity_type)}{row.entity_id ? ` #${row.entity_id}` : ''}</span> : '—'}</td>
                    <td data-label="Severity"><span className={`admin-audit-severity severity-${row.severity}`}><AlertTriangle size={13}/>{label(row.severity)}</span></td>
                    <td data-label="Outcome"><span className={`admin-audit-outcome outcome-${row.outcome}`}>{row.outcome === 'success' ? '✓ ' : '× '}{label(row.outcome)}</span></td>
                    <td data-label="Details"><button type="button" className="admin-audit-details-button" aria-label={`View details for ${actionSentence(row)}`} onClick={(event) => { event.stopPropagation(); openDrawer(row); }}>View details</button></td>
                  </tr>,
                ];
              })}
            </tbody>
          </table>
        )}
      </div>

      {pageSize > 0 && pagination.total > 0 && (
        <div className="admin-audit-pagination">
          <span>Page {pagination.page} of {Math.max(1, Math.ceil(pagination.total / pagination.pageSize))}</span>
          <div><button type="button" className="button secondary" disabled={loading || pagination.page <= 1} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={15}/> Previous</button><button type="button" className="button secondary" disabled={loading || pagination.page >= Math.ceil(pagination.total / pagination.pageSize)} onClick={() => setPage((current) => current + 1)}>Next <ChevronRight size={15}/></button></div>
        </div>
      )}

      {drawerRow && (
        <div className="admin-audit-drawer-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDrawerRow(null); }}>
          <aside className="admin-audit-drawer" ref={drawerRef} role="dialog" aria-modal="true" aria-label="Audit record details" tabIndex="-1">
            <header><div><span className={`admin-audit-severity severity-${drawerDetails?.severity || drawerRow.severity}`}>{label(drawerDetails?.severity || drawerRow.severity)}</span><h2>{actionSentence(drawerDetails || drawerRow)}</h2></div><button type="button" aria-label="Close audit details" onClick={() => setDrawerRow(null)}><X size={18}/></button></header>
            <div className="admin-audit-drawer-body">
              <dl>
                <div><dt>Raw action</dt><dd>{drawerDetails?.action}</dd></div>
                <div><dt>Outcome</dt><dd><span className={`admin-audit-outcome outcome-${drawerDetails?.outcome || drawerRow.outcome}`}>{label(drawerDetails?.outcome || drawerRow.outcome)}</span></dd></div>
                <div><dt>Exact time</dt><dd>{formatDate(drawerDetails?.created_at || drawerRow.created_at)}</dd></div>
                <div><dt>Actor</dt><dd>{drawerDetails?.actor_name || drawerRow.actor_name || 'System'} · #{drawerDetails?.actor_id || drawerRow.actor_id || 'system'}</dd></div>
                <div><dt>Target</dt><dd>{drawerDetails?.entity_type ? `${label(drawerDetails.entity_type)}${drawerDetails.entity_id ? ` #${drawerDetails.entity_id}` : ''}` : 'No target'}</dd></div>
                <div><dt>Request ID</dt><dd><code>{drawerDetails?.request_id || 'Not recorded'}</code>{drawerDetails?.request_id && <button type="button" aria-label="Copy request ID" onClick={() => copyText(drawerDetails.request_id)}><Copy size={14}/></button>}</dd></div>
                {drawerDetails?.request_id && <button type="button" className="button secondary" onClick={() => { updateFilter('requestId', drawerDetails.requestId || drawerDetails.request_id); setDrawerRow(null); }}>Show all events of this request</button>}
                <div><dt>IP address</dt><dd>{drawerDetails?.ip_address || 'Not recorded'}</dd></div>
                <div><dt>User agent</dt><dd>{drawerDetails?.user_agent || 'Not recorded'}</dd></div>
                <div><dt>Module</dt><dd>{label(drawerDetails?.module || drawerRow.module)}</dd></div>
              </dl>
              {drawerDetails?.detailError && <div className="alert error" role="alert">{drawerDetails.detailError}</div>}
              <details className="admin-audit-metadata" open>
                <summary>Metadata</summary>
                <div className="admin-audit-metadata-actions"><button type="button" aria-label="Copy metadata" onClick={() => copyText(JSON.stringify(drawerDetails?.details || {}, null, 2))}><Copy size={14}/></button></div>
                <pre>{drawerDetails?.details ? JSON.stringify(drawerDetails.details, null, 2) : 'No metadata was recorded.'}</pre>
              </details>
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
