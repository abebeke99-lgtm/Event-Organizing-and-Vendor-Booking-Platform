import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import { translateText, useLanguage } from './language.js';

const EMPTY_FORM = {
  fromAccount: '',
  toAccount: '',
  senderName: '',
  receiverName: '',
  senderUserId: '',
  receiverUserId: '',
  amount: '',
  currency: 'ETB',
};

function formatAmount(value, currency) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(value));
  } catch {
    return `${Number(value || 0).toLocaleString()} ${currency}`;
  }
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AdminBankTransfers({ user }) {
  const language = useLanguage();
  const t = (value) => translateText(value, language);
  const [rows, setRows] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0 });
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [decision, setDecision] = useState(null);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const canCreate = hasAdminPermission(user, 'payments.manage');
  const canDecide = hasAdminPermission(user, 'payments.process');
  const canExport = hasAdminPermission(user, 'payments.export');

  const load = useCallback(async (signal) => {
    const [transfers, accountResponse] = await Promise.all([
      apiClient.get('/bank-transfers', { params: {
        page, pageSize: 20, status, q: query || undefined,
        dateFrom: dateFrom || undefined, dateTo: dateTo || undefined,
      }, signal }),
      apiClient.get('/bank-transfers/accounts/summary', { signal }),
    ]);
    setRows(Array.isArray(transfers.data?.data) ? transfers.data.data : []);
    setPagination(transfers.data?.pagination || { page, pageSize: 20, total: 0 });
    setAccounts(Array.isArray(accountResponse.data?.data) ? accountResponse.data.data : []);
  }, [dateFrom, dateTo, language, page, query, status]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    load(controller.signal)
      .catch((issue) => {
        if (issue.code !== 'ERR_CANCELED' && !controller.signal.aborted) {
          setError(issue.response?.data?.error || issue.message || t('Transfers could not be loaded.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [load, reload]);

  async function submitTransfer(event) {
    event.preventDefault();
    if (saving || !globalThis.crypto?.randomUUID) {
      if (!globalThis.crypto?.randomUUID) setError(t('Secure transfer submission is unavailable in this browser.'));
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.post('/bank-transfers', {
        ...form,
        amount: Number(form.amount),
        senderUserId: form.senderUserId ? Number(form.senderUserId) : null,
        receiverUserId: form.receiverUserId ? Number(form.receiverUserId) : null,
        idempotencyKey: globalThis.crypto.randomUUID(),
      });
      setForm(EMPTY_FORM);
      setNotice(t('Pending transfer record created. No money has been moved by this record.'));
      setReload((value) => value + 1);
    } catch (issue) {
      setError(issue.response?.data?.error || issue.message || t('Transfer could not be recorded.'));
    } finally {
      setSaving(false);
    }
  }

  async function decideTransfer(event) {
    event.preventDefault();
    if (!decision || saving) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.patch(`/bank-transfers/${decision.id}/decision`, {
        decision: decision.action,
        ...(decision.action === 'rejected' ? { reason } : {}),
      });
      setNotice(decision.action === 'approved'
        ? t('Transfer marked completed. This action records an externally verified transfer only.')
        : t('Pending transfer rejected.'));
      setDecision(null);
      setReason('');
      setReload((value) => value + 1);
    } catch (issue) {
      setError(issue.response?.data?.error || issue.message || t('Transfer decision could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  async function exportTransfers() {
    setError('');
    try {
      const response = await apiClient.get('/bank-transfers/export', {
        params: { status, q: query || undefined, dateFrom: dateFrom || undefined, dateTo: dateTo || undefined },
        responseType: 'blob',
      });
      download(response.data, 'bank-transfers.csv');
    } catch (issue) {
      setError(issue.response?.data?.error || issue.message || t('Transfers could not be exported.'));
    }
  }

  return <section className="panel admin-bank-transfers" aria-labelledby="admin-bank-transfers-title">
    <header className="financial-section-heading">
      <div><h2 id="admin-bank-transfers-title">{t('Bank Account Transfers')}</h2><p>{t('Recorded bank movements by account. Approving marks an externally verified transfer completed; it does not initiate a bank payment.')}</p></div>
      <div>
        <button className="button secondary" type="button" onClick={() => setReload((value) => value + 1)} disabled={loading}><RefreshCw size={15}/>{t('Refresh')}</button>
        <button className="button secondary" type="button" onClick={exportTransfers} disabled={!canExport}><Download size={15}/>{t('Download CSV')}</button>
      </div>
    </header>
    {error && <p className="alert error" role="alert">{error}</p>}
    {notice && <p className="alert success" role="status">{notice}</p>}
    {accounts.length > 0 && <div className="financial-summary-grid">
      {accounts.map((account) => <article className="financial-summary-card" key={`${account.account}-${account.currency}`}>
        <div className="financial-summary-heading"><span>{account.account} · {account.currency}</span></div>
        <strong>{formatAmount(account.balance, account.currency)}</strong>
        <small>{t('Incoming')} {formatAmount(account.incoming, account.currency)} · {t('Outgoing')} {formatAmount(account.outgoing, account.currency)}</small>
      </article>)}
    </div>}
    {canCreate && <form className="admin-bank-transfer-form" onSubmit={submitTransfer}>
      <h3>{t('Record a pending transfer')}</h3>
      <p>{t('Use account labels and masked account identifiers only. Link a receiver user ID to make the completed transfer visible to that provider.')}</p>
      <div className="admin-bank-transfer-fields">
        <label>{t('Source account label')}<input required maxLength={120} value={form.fromAccount} onChange={(event) => setForm({ ...form, fromAccount: event.target.value })}/></label>
        <label>{t('Destination account label')}<input required maxLength={120} value={form.toAccount} onChange={(event) => setForm({ ...form, toAccount: event.target.value })}/></label>
        <label>{t('Sender name')}<input required maxLength={160} value={form.senderName} onChange={(event) => setForm({ ...form, senderName: event.target.value })}/></label>
        <label>{t('Receiver name')}<input required maxLength={160} value={form.receiverName} onChange={(event) => setForm({ ...form, receiverName: event.target.value })}/></label>
        <label>{t('Sender user ID (optional)')}<input inputMode="numeric" value={form.senderUserId} onChange={(event) => setForm({ ...form, senderUserId: event.target.value })}/></label>
        <label>{t('Receiver user ID (optional)')}<input inputMode="numeric" value={form.receiverUserId} onChange={(event) => setForm({ ...form, receiverUserId: event.target.value })}/></label>
        <label>{t('Amount')}<input required type="number" min="0.01" step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })}/></label>
        <label>{t('Currency')}<select value={form.currency} onChange={(event) => setForm({ ...form, currency: event.target.value })}><option>ETB</option><option>USD</option><option>EUR</option><option>GBP</option></select></label>
      </div>
      <button className="button" type="submit" disabled={saving}>{saving ? t('Saving…') : t('Create pending record')}</button>
    </form>}
    <form className="admin-bank-transfers-filters" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setPage(1); }}>
      <label><Search size={15}/><span className="sr-only">{t('Search')}</span><input value={search} maxLength={120} onChange={(event) => setSearch(event.target.value)} placeholder={t('Search reference, account, sender, or receiver')}/></label>
      <select aria-label={t('Filter transfer status')} value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        {['all', 'pending', 'completed', 'rejected', 'failed', 'cancelled'].map((value) => <option value={value} key={value}>{value === 'all' ? t('All statuses') : t(value[0].toUpperCase() + value.slice(1))}</option>)}
      </select>
      <label>{t('From')}<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }}/></label>
      <label>{t('To')}<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); setPage(1); }}/></label>
      <button className="button secondary" type="submit">{t('Search')}</button>
    </form>
    <div className="financial-table-scroll">
      <table className="financial-activity-table admin-bank-transfers-table">
        <thead><tr><th>{t('Date')}</th><th>{t('Reference')}</th><th>{t('Sender Account')}</th><th>{t('Receiver Account')}</th><th>{t('Amount')}</th><th>{t('Status')}</th>{canDecide && <th>{t('Actions')}</th>}</tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={canDecide ? 7 : 6}>{t('Loading transfer records…')}</td></tr>
            : rows.length ? rows.map((row) => <tr key={row.id}>
              <td>{formatDate(row.created_at)}</td>
              <td>{row.reference}</td>
              <td>{row.from_account}<small>{row.sender_name}{row.sender_email ? ` · ${row.sender_email}` : ''}</small></td>
              <td>{row.to_account}<small>{row.receiver_name}{row.receiver_email ? ` · ${row.receiver_email}` : ''}</small></td>
              <td>{formatAmount(row.amount, row.currency)}</td>
              <td><span className={`financial-status status-${row.status}`}>{t(row.status[0].toUpperCase() + row.status.slice(1))}</span></td>
              {canDecide && <td>{row.status === 'pending' ? <div className="admin-financial-actions">
                <button type="button" onClick={() => setDecision({ id: row.id, action: 'approved', reference: row.reference })} aria-label={`${t('Approve transfer')} ${row.reference}`}>{t('Approve')}</button>
                <button type="button" onClick={() => setDecision({ id: row.id, action: 'rejected', reference: row.reference })} aria-label={`${t('Reject transfer')} ${row.reference}`}>{t('Reject')}</button>
              </div> : '—'}</td>}
            </tr>) : <tr><td colSpan={canDecide ? 7 : 6} className="financial-empty-state">{error ? t('Transfer records are unavailable.') : t('No bank transfers match these filters.')}</td></tr>}
        </tbody>
      </table>
    </div>
    <footer className="admin-financial-pagination">
      <span>{t('{count} transfers').replace('{count}', String(pagination.total))}</span>
      <div><button type="button" aria-label="Previous transfer page" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)}>‹</button><strong>{page}</strong><button type="button" aria-label="Next transfer page" disabled={page * pagination.pageSize >= pagination.total || loading} onClick={() => setPage((value) => value + 1)}>›</button></div>
    </footer>
    {decision && <div className="overlay" onMouseDown={(event) => event.target === event.currentTarget && setDecision(null)}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="transfer-decision-title">
        <h2 id="transfer-decision-title">{decision.action === 'approved' ? t('Confirm completed transfer') : t('Reject pending transfer')}</h2>
        <p>{t('Reference')} {decision.reference}. {t('Only confirm completion after verifying the external bank transfer.')}</p>
        {decision.action === 'rejected' && <label>{t('Reason')}<input required minLength={5} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}/></label>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDecision(null)} disabled={saving}>{t('Cancel')}</button><button type="button" className="button" onClick={(event) => void decideTransfer(event)} disabled={saving || (decision.action === 'rejected' && reason.trim().length < 5)}>{saving ? t('Saving…') : decision.action === 'approved' ? t('Mark completed') : t('Reject transfer')}</button></div>
      </section>
    </div>}
  </section>;
}
