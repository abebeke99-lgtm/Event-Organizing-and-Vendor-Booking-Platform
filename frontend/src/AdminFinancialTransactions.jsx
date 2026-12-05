import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Download, Eye, Search, X } from 'lucide-react';
import apiClient from './api/axios.js';

const EMPTY_PAGINATION = { page: 1, pageSize: 20, total: 0 };
const PAYMENT_STATUSES = [
  'pending', 'authorized', 'successful', 'failed', 'cancelled',
  'refunded', 'partially_refunded', 'refund_pending',
];
const REFUND_STATUSES = ['pending', 'processing', 'succeeded', 'failed', 'rejected'];

function formatAmount(amount, currency) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return `${amount ?? '—'} ${currency || ''}`.trim();
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(value);
  } catch {
    return `${value.toLocaleString()} ${currency || ''}`.trim();
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function statusLabel(status) {
  return ({
    successful: 'Successful',
    paid: 'Successful',
    partially_refunded: 'Partially refunded',
    refund_pending: 'Refund pending',
    succeeded: 'Succeeded',
  })[status] || String(status || 'Unknown').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function errorText(issue) {
  return issue.response?.data?.error || issue.message || 'The request could not be completed.';
}

function DetailModal({ paymentId, onClose }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiClient.get(`/admin/payments/${paymentId}`, { signal: controller.signal })
      .then((response) => setDetail(response.data?.data))
      .catch((issue) => {
        if (issue.name !== 'AbortError' && issue.code !== 'ERR_CANCELED') setError(errorText(issue));
      });
    return () => controller.abort();
  }, [paymentId]);

  return (
    <div className="overlay admin-payment-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="modal admin-payment-modal" role="dialog" aria-modal="true" aria-labelledby="financial-detail-title">
        <div className="modal-head"><h2 id="financial-detail-title">Payment details · #{paymentId}</h2><button className="icon-button" type="button" onClick={onClose} aria-label="Close"><X size={18}/></button></div>
        <div className="modal-body">
          {error && <div className="alert error" role="alert">{error}</div>}
          {!detail && !error && <p>Loading transaction history…</p>}
          {detail && <>
            <h3>Transaction</h3>
            <p>{detail.payment.booking_reference} · {detail.payment.event_title}</p>
            <p>{formatAmount(detail.payment.amount, detail.payment.currency)} · {statusLabel(detail.payment.status)}</p>
            <p>Method: {detail.payment.payment_method || 'Not recorded'} · Provider: {detail.payment.provider || 'Not configured'}</p>
            <h3>Refunds</h3>
            {detail.refunds.length
              ? detail.refunds.map((refund) => <article className="admin-payment-history-row" key={refund.id}><strong>Refund #{refund.id} · {statusLabel(refund.status)}</strong><span>{formatAmount(refund.amount, refund.currency)} · {refund.reason}</span>{refund.decision_reason && <span>Decision: {refund.decision_reason}</span>}</article>)
              : <p>No refund requests.</p>}
            <h3>Immutable history</h3>
            {detail.history.length
              ? detail.history.map((entry) => <article className="admin-payment-history-row" key={entry.id}><strong>{statusLabel(entry.action)}</strong><span>{formatDate(entry.created_at)} · {entry.actor_name || (entry.actor_id ? `Actor #${entry.actor_id}` : 'Provider')}</span><span>{entry.from_status || '—'} → {entry.to_status || '—'}</span></article>)
              : <p>No history events recorded.</p>}
          </>}
        </div>
        <div className="modal-foot"><button className="button secondary" type="button" onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

export default function AdminFinancialTransactions({
  mode = 'payments',
  dateFrom = '',
  dateTo = '',
  canManageRefunds = false,
  canExport = false,
}) {
  const isRefunds = mode === 'refunds';
  const [rows, setRows] = useState([]);
  const [pagination, setPagination] = useState(EMPTY_PAGINATION);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDirection, setSortDirection] = useState('desc');
  const [integrationConfigured, setIntegrationConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [decision, setDecision] = useState(null);
  const [reason, setReason] = useState('');
  const statuses = isRefunds ? REFUND_STATUSES : PAYMENT_STATUSES;

  const load = useCallback(async (page = 1, signal) => {
    setLoading(true);
    setError('');
    try {
      const params = {
        page,
        pageSize: pagination.pageSize,
        ...(query ? { q: query } : {}),
        ...(status ? { status } : {}),
        ...(dateFrom ? { dateFrom } : {}),
        ...(dateTo ? { dateTo } : {}),
        ...(!isRefunds && method.trim() ? { method: method.trim() } : {}),
        ...(!isRefunds ? { sortBy, sortDirection } : {}),
      };
      const response = await apiClient.get(isRefunds ? '/admin/refunds' : '/admin/payments', { params, signal });
      setRows(Array.isArray(response.data?.data) ? response.data.data : []);
      setPagination(response.data?.pagination || EMPTY_PAGINATION);
      setIntegrationConfigured(Boolean(response.data?.integration?.configured));
    } catch (issue) {
      if (issue.name !== 'AbortError' && issue.code !== 'ERR_CANCELED') setError(errorText(issue));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [dateFrom, dateTo, isRefunds, method, pagination.pageSize, query, sortBy, sortDirection, status]);

  useEffect(() => {
    const controller = new AbortController();
    void load(1, controller.signal);
    return () => controller.abort();
  }, [load]);

  async function exportRecords() {
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.get(isRefunds ? '/admin/refunds/export' : '/admin/payments/export', {
        params: {
          ...(query ? { q: query } : {}),
          ...(status ? { status } : {}),
          ...(dateFrom ? { dateFrom } : {}),
          ...(dateTo ? { dateTo } : {}),
          ...(!isRefunds && method.trim() ? { method: method.trim() } : {}),
        },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = isRefunds ? 'refund-report.csv' : 'payment-report.csv';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  function clearFilters() {
    setQueryInput('');
    setQuery('');
    setStatus('');
    setMethod('');
  }

  async function decideRefund(nextDecision) {
    if (!decision || (nextDecision === 'rejected' && reason.trim().length < 5)) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.patch(`/admin/refunds/${decision.id}/decision`, {
        decision: nextDecision,
        ...(nextDecision === 'rejected' ? { reason: reason.trim() } : {}),
      });
      setNotice(response.data?.data?.status === 'processing'
        ? 'Refund submitted; it is not marked successful until the provider confirms.'
        : `Refund request ${response.data?.data?.status || 'updated'}.`);
      setDecision(null);
      setReason('');
      await load(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setBusy(false);
    }
  }

  function sortHeader(label, key) {
    return <button className="admin-financial-sort" type="button" onClick={() => {
      setSortDirection(sortBy === key && sortDirection === 'asc' ? 'desc' : 'asc');
      setSortBy(key);
    }} aria-label={`Sort by ${label}`}>
      {label}{sortBy === key ? (sortDirection === 'asc' ? ' ↑' : ' ↓') : ''}
    </button>;
  }

  return (
    <section className="panel admin-financial-table-panel">
      <div className="financial-transactions-toolbar">
        <h2>{isRefunds ? 'Refund Transactions' : 'Payment Transactions'}</h2>
        {canExport && <button className="button secondary" type="button" onClick={() => void exportRecords()} disabled={busy}>
          <Download size={14}/>{busy ? 'Exporting…' : 'Export filtered CSV'}
        </button>}
      </div>
      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}
      <form className="admin-financial-filters" onSubmit={(event) => { event.preventDefault(); setQuery(queryInput.trim()); }}>
        <label><Search size={14}/><input value={queryInput} maxLength={120} onChange={(event) => setQueryInput(event.target.value)} placeholder={isRefunds ? 'Search refunds…' : 'Search name, email or reference…'}/></label>
        <select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>{statuses.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}
        </select>
        {!isRefunds && <input className="financial-method-filter" value={method} maxLength={80} onChange={(event) => setMethod(event.target.value)} placeholder="Payment method" aria-label="Filter by payment method"/>}
        <span className="financial-applied-date"><CalendarDays size={14}/>{dateFrom || dateTo ? `${dateFrom || 'Any date'} – ${dateTo || 'Any date'}` : 'All dates'}</span>
        <button className="button secondary financial-clear-filters" type="button" onClick={clearFilters}>Clear filters</button>
        <button className="button secondary financial-apply-filters" type="submit">Search</button>
        <label className="financial-page-size"><span>Rows</span><select value={pagination.pageSize} onChange={(event) => setPagination((current) => ({ ...current, page: 1, pageSize: Number(event.target.value) }))} aria-label="Rows per page">
          {[10, 20, 50, 100].map((size) => <option value={size} key={size}>{size}</option>)}
        </select></label>
      </form>
      <div className="admin-financial-table-wrap"><table className="admin-financial-table">
        {!isRefunds ? <>
          <thead><tr>
            <th>{sortHeader('Transaction ID', 'id')}</th><th>{sortHeader('Customer', 'customer')}</th><th>{sortHeader('Event / Booking', 'event')}</th>
            <th>{sortHeader('Method', 'payment_method')}</th><th>{sortHeader('Amount', 'amount')}</th><th>{sortHeader('Payment Date', 'created_at')}</th>
            <th>{sortHeader('Status', 'status')}</th><th>Action</th>
          </tr></thead>
          <tbody>{loading
            ? <tr><td colSpan="8" className="admin-financial-empty">Loading payment transactions…</td></tr>
            : rows.length === 0 ? <tr><td colSpan="8" className="admin-financial-empty">{error ? 'Payment records are unavailable.' : 'No payment transactions found.'}</td></tr>
              : rows.map((row) => <tr key={row.id}>
                <td>TRX-{row.id}</td><td>{row.customer_name || '—'}<small>{row.customer_email}</small></td>
                <td>{row.event_title || row.booking_reference || '—'}<small>{row.booking_reference}</small></td>
                <td>{row.payment_method || 'Not recorded'}</td><td>{formatAmount(row.amount, row.currency)}</td>
                <td>{formatDate(row.created_at)}</td><td><span className={`admin-financial-status ${row.status}`}>{statusLabel(row.status)}</span></td>
                <td><button type="button" className="admin-financial-view" onClick={() => setDetailId(row.id)}>View</button></td>
              </tr>)}
          </tbody>
        </> : <>
          <thead><tr><th>Refund ID</th><th>Payment</th><th>Customer</th><th>Amount</th><th>Reason</th><th>Status</th><th>Requested</th><th>Action</th></tr></thead>
          <tbody>{loading
            ? <tr><td colSpan="8" className="admin-financial-empty">Loading refund requests…</td></tr>
            : rows.length === 0 ? <tr><td colSpan="8" className="admin-financial-empty">{error ? 'Refund records are unavailable.' : 'No refund requests found.'}</td></tr>
              : rows.map((row) => <tr key={row.id}>
                <td>REF-{row.id}</td><td>#{row.payment_id}<small>{row.booking_reference}</small></td>
                <td>{row.customer_name || '—'}<small>{row.customer_email}</small></td><td>{formatAmount(row.amount, row.currency)}</td>
                <td>{row.reason}</td><td><span className={`admin-financial-status ${row.status}`}>{statusLabel(row.status)}</span></td>
                <td>{formatDate(row.created_at)}</td><td><div className="admin-financial-actions">
                  {canManageRefunds && row.status === 'pending' && <>
                    <button type="button" aria-label={`Approve refund ${row.id}`} disabled={busy || !integrationConfigured} onClick={() => { setReason(''); setDecision(row); }}><Check size={12}/></button>
                    <button type="button" aria-label={`Reject refund ${row.id}`} onClick={() => { setReason(''); setDecision({ ...row, rejecting: true }); }}><X size={12}/></button>
                  </>}
                  <button type="button" aria-label={`View refund payment ${row.id}`} onClick={() => setDetailId(row.payment_id)}><Eye size={12}/></button>
                </div></td>
              </tr>)}
          </tbody>
        </>}
      </table></div>
      <footer className="admin-financial-pagination">
        <span>Showing {rows.length ? ((pagination.page - 1) * pagination.pageSize) + 1 : 0}–{Math.min(pagination.page * pagination.pageSize, pagination.total)} of {pagination.total}</span>
        <div><button type="button" disabled={pagination.page <= 1 || loading} onClick={() => void load(pagination.page - 1)} aria-label="Previous page"><ChevronLeft size={15}/></button>
          <strong>{pagination.page}</strong><button type="button" disabled={pagination.page * pagination.pageSize >= pagination.total || loading} onClick={() => void load(pagination.page + 1)} aria-label="Next page"><ChevronRight size={15}/></button>
        </div>
      </footer>
      {detailId !== null && <DetailModal paymentId={detailId} onClose={() => setDetailId(null)}/>}
      {decision && (
        <div className="overlay admin-payment-overlay" onMouseDown={(event) => event.target === event.currentTarget && setDecision(null)}>
          <section className="modal admin-payment-modal" role="dialog" aria-modal="true" aria-labelledby="refund-decision-title">
            <div className="modal-head"><h2 id="refund-decision-title">{decision.rejecting ? `Reject refund #${decision.id}` : `Approve refund #${decision.id}?`}</h2>
              <button className="icon-button" type="button" onClick={() => setDecision(null)} aria-label="Close"><X size={18}/></button></div>
            <div className="modal-body">
              <p><strong>{formatAmount(decision.amount, decision.currency)}</strong> requested against payment #{decision.payment_id} for {decision.customer_name || 'the customer'}.</p>
              <p className="muted">An approved refund is not successful until the provider confirms it. Approval is unavailable without an enabled provider adapter.</p>
              {decision.rejecting && <label className="field"><span>Rejection reason (required)</span><textarea required minLength={5} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/></label>}
            </div>
            <div className="modal-foot"><button className="button secondary" type="button" onClick={() => setDecision(null)}>Cancel</button>
              <button className={`button ${decision.rejecting ? 'danger' : ''}`} type="button" disabled={busy || (decision.rejecting && reason.trim().length < 5)} onClick={() => void decideRefund(decision.rejecting ? 'rejected' : 'approved')}>
                {busy ? 'Saving…' : decision.rejecting ? 'Reject request' : 'Approve and submit'}
              </button></div>
          </section>
        </div>
      )}
    </section>
  );
}
