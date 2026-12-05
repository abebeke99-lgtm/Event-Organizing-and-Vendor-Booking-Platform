import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Check, ChevronLeft, ChevronRight, CirclePlus, Clock3, Pencil, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import './adminLoyaltyManagement.css';

const EMPTY_FORM = {
  name: '',
  description: '',
  points_per_100_spent: '',
  minimum_redemption_points: '',
  redemption_value_per_100_points: '',
  is_active: true,
};
const DEFAULT_PAGINATION = { page: 1, pageSize: 10, total: 0 };

function errorText(issue) {
  return issue.response?.data?.error || issue.message || 'The request could not be completed.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function SummaryCard({ icon: Icon, label, value, tone, loading }) {
  return (
    <article className={`loyalty-summary-card ${tone}`}>
      <span className="loyalty-summary-icon"><Icon size={19}/></span>
      <div><small>{label}</small>{loading ? <span className="loyalty-count-skeleton"/> : <strong>{value}</strong>}</div>
    </article>
  );
}

export default function AdminLoyaltyManagement({ user }) {
  const canCreate = hasAdminPermission(user, 'loyalty.create');
  const canEdit = hasAdminPermission(user, 'loyalty.edit');
  const canAdjust = hasAdminPermission(user, 'loyalty.adjust');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ total: 0, active: 0, inactive: 0 });
  const [pagination, setPagination] = useState(DEFAULT_PAGINATION);
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingProgramId, setUpdatingProgramId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [initialForm, setInitialForm] = useState(EMPTY_FORM);
  const [activeTab, setActiveTab] = useState('programs');
  const [customers, setCustomers] = useState([]);
  const [customerPagination, setCustomerPagination] = useState(DEFAULT_PAGINATION);
  const [customerQueryInput, setCustomerQueryInput] = useState('');
  const [customerQuery, setCustomerQuery] = useState('');
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customerError, setCustomerError] = useState('');
  const [customerReload, setCustomerReload] = useState(0);
  const [pointsModal, setPointsModal] = useState(null);
  const [pointsForm, setPointsForm] = useState({ direction: 'award', points: '', reason: '' });
  const [pointsSaving, setPointsSaving] = useState(false);
  const [pointsError, setPointsError] = useState('');
  const [transactions, setTransactions] = useState([]);
  const [transactionsPagination, setTransactionsPagination] = useState(DEFAULT_PAGINATION);
  const [transactionsLoading, setTransactionsLoading] = useState(false);

  const loadCustomers = useCallback(async (page = 1, signal) => {
    setCustomersLoading(true);
    setCustomerError('');
    try {
      const response = await apiClient.get('/admin/loyalty-customers', {
        params: {
          page,
          pageSize: customerPagination.pageSize,
          ...(customerQuery ? { q: customerQuery } : {}),
        },
        signal,
      });
      if (!Array.isArray(response.data?.data)) throw new Error('The customer points response was invalid.');
      setCustomers(response.data.data);
      setCustomerPagination(response.data.pagination || { ...DEFAULT_PAGINATION, page, pageSize: customerPagination.pageSize });
    } catch (issue) {
      if (issue.name !== 'AbortError' && issue.code !== 'ERR_CANCELED') {
        setCustomers([]);
        setCustomerError(errorText(issue));
      }
    } finally {
      if (!signal?.aborted) setCustomersLoading(false);
    }
  }, [customerPagination.pageSize, customerQuery]);

  useEffect(() => {
    if (activeTab !== 'customers') return undefined;
    const controller = new AbortController();
    void loadCustomers(1, controller.signal);
    return () => controller.abort();
  }, [activeTab, customerReload, loadCustomers]);

  async function loadTransactions(customer, page = 1) {
    setTransactionsLoading(true);
    setPointsError('');
    setTransactions([]);
    try {
      const response = await apiClient.get(`/admin/loyalty-customers/${customer.id}/transactions`, {
        params: { page, pageSize: 10 },
      });
      if (!Array.isArray(response.data?.data)) throw new Error('The points history response was invalid.');
      setTransactions(response.data.data);
      setTransactionsPagination(response.data.pagination || { ...DEFAULT_PAGINATION, page, pageSize: 10 });
    } catch (issue) {
      setPointsError(errorText(issue));
    } finally {
      setTransactionsLoading(false);
    }
  }

  function openAdjustment(customer) {
    setPointsForm({ direction: 'award', points: '', reason: '' });
    setPointsError('');
    setPointsModal({ mode: 'adjust', customer });
  }

  async function openHistory(customer, page = 1) {
    setPointsModal({ mode: 'history', customer });
    await loadTransactions(customer, page);
  }

  function closePointsModal() {
    if (pointsSaving) return;
    if (pointsModal?.mode === 'adjust'
      && (pointsForm.points || pointsForm.reason)
      && !window.confirm('Discard this points adjustment?')) return;
    setPointsModal(null);
    setPointsError('');
  }

  async function submitAdjustment(event) {
    event.preventDefault();
    if (pointsSaving || !canAdjust || pointsModal?.mode !== 'adjust') return;
    setPointsSaving(true);
    setPointsError('');
    setError('');
    setNotice('');
    try {
      await apiClient.post(`/admin/loyalty-customers/${pointsModal.customer.id}/adjustments`, {
        direction: pointsForm.direction,
        points: Number(pointsForm.points),
        reason: pointsForm.reason.trim(),
      });
      setNotice(`Points ${pointsForm.direction === 'award' ? 'awarded to' : 'deducted from'} ${pointsModal.customer.full_name}.`);
      setPointsModal(null);
      setCustomerReload((current) => current + 1);
    } catch (issue) {
      setPointsError(errorText(issue));
    } finally {
      setPointsSaving(false);
    }
  }

  const filters = useMemo(() => ({
    ...(query ? { q: query } : {}),
    ...(status ? { status } : {}),
    pageSize: pagination.pageSize,
  }), [pagination.pageSize, query, status]);

  const load = useCallback(async (page = 1, signal) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/loyalty-programs', {
        params: { ...filters, page },
        signal,
      });
      if (!Array.isArray(response.data?.data)) throw new Error('The loyalty program response was invalid.');
      setRows(response.data.data);
      setPagination(response.data.pagination || { ...DEFAULT_PAGINATION, page, pageSize: filters.pageSize });
      setSummary(response.data.summary || { total: 0, active: 0, inactive: 0 });
      setLastUpdated(new Date().toLocaleString());
    } catch (issue) {
      if (issue.name !== 'AbortError' && issue.code !== 'ERR_CANCELED') {
        setRows([]);
        setError(errorText(issue));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    const controller = new AbortController();
    void load(1, controller.signal);
    return () => controller.abort();
  }, [load]);

  function openCreate() {
    setForm(EMPTY_FORM);
    setInitialForm(EMPTY_FORM);
    setModal({ mode: 'create' });
  }

  function openEdit(program) {
    const values = {
      name: program.name,
      description: program.description || '',
      points_per_100_spent: String(program.points_per_100_spent),
      minimum_redemption_points: String(program.minimum_redemption_points),
      redemption_value_per_100_points: String(program.redemption_value_per_100_points),
      is_active: program.is_active,
    };
    setForm(values);
    setInitialForm(values);
    setModal({ mode: 'edit', id: program.id });
  }

  function closeModal() {
    if (saving) return;
    if (JSON.stringify(form) !== JSON.stringify(initialForm)
      && !window.confirm('Discard the unsaved loyalty program changes?')) return;
    setModal(null);
  }

  function updateField(event) {
    const { name, value, type, checked } = event.target;
    setForm((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }));
  }

  async function saveProgram(event) {
    event.preventDefault();
    if (!modal || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      points_per_100_spent: Number(form.points_per_100_spent),
      minimum_redemption_points: Number(form.minimum_redemption_points),
      redemption_value_per_100_points: Number(form.redemption_value_per_100_points),
      is_active: Boolean(form.is_active),
    };
    try {
      if (modal.mode === 'edit') {
        await apiClient.patch(`/admin/loyalty-programs/${modal.id}`, payload);
        setNotice('Loyalty program updated.');
      } else {
        await apiClient.post('/admin/loyalty-programs', payload);
        setNotice('Loyalty program created.');
      }
      setModal(null);
      await load(1);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(program) {
    if (updatingProgramId !== null) return;
    const nextActive = !program.is_active;
    if (!nextActive && !window.confirm(`Deactivate “${program.name}”? Existing records will be preserved.`)) return;
    setUpdatingProgramId(program.id);
    setError('');
    setNotice('');
    try {
      await apiClient.patch(`/admin/loyalty-programs/${program.id}`, { is_active: nextActive });
      setNotice(`Loyalty program ${nextActive ? 'activated' : 'deactivated'}.`);
      await load(pagination.page);
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setUpdatingProgramId(null);
    }
  }

  const canSubmit = modal?.mode === 'create' ? canCreate : canEdit;

  return (
    <section className="admin-loyalty-page" aria-labelledby="loyalty-title">
      <header className="loyalty-page-heading">
        <div className="loyalty-title-group">
          <span className="loyalty-title-icon"><Award size={23}/></span>
          <div>
            <p className="eyebrow">Administrator Dashboard</p>
            <h1 id="loyalty-title">Loyalty Management</h1>
            <p className="muted">Manage loyalty programs, customer points, and audited adjustments.</p>
          </div>
        </div>
        <div className="loyalty-heading-actions">
          <div className="loyalty-last-updated" role="status"><Clock3 size={13}/>{lastUpdated ? `Last updated ${lastUpdated}` : 'Program data is loading'}</div>
          <button className="button secondary" type="button" onClick={() => void load(pagination.page)} disabled={loading || updatingProgramId !== null}>
            <RefreshCw size={15}/> Refresh
          </button>
          {canCreate && <button className="button" type="button" onClick={openCreate}>
            <CirclePlus size={16}/> Add Loyalty Program
          </button>}
        </div>
      </header>

      {notice && <div className="alert success" role="status">{notice}</div>}
      {error && <div className="alert error" role="alert">{error}</div>}

      <div className="loyalty-summary-grid">
        <SummaryCard icon={Award} label="Total Programs" value={summary.total} tone="blue" loading={loading}/>
        <SummaryCard icon={Check} label="Active Programs" value={summary.active} tone="green" loading={loading}/>
        <SummaryCard icon={ShieldCheck} label="Inactive Programs" value={summary.inactive} tone="gray" loading={loading}/>
      </div>

      <nav className="loyalty-view-tabs" aria-label="Loyalty management sections">
        <button type="button" aria-current={activeTab === 'programs' ? 'page' : undefined} onClick={() => setActiveTab('programs')}><Award size={15}/> Programs</button>
        <button type="button" aria-current={activeTab === 'customers' ? 'page' : undefined} onClick={() => setActiveTab('customers')}><Users size={15}/> Customer Points</button>
      </nav>

      {activeTab === 'programs' && <section className="loyalty-program-panel">
        <div className="loyalty-panel-heading">
          <div><h2>Program Management</h2><p>Program policies are stored for administration. Customer point balances are not changed here.</p></div>
          <span><Users size={15}/>{pagination.total} records</span>
        </div>
        <form className="loyalty-filters" onSubmit={(event) => { event.preventDefault(); setQuery(queryInput.trim()); }}>
          <label className="loyalty-search"><Search size={16}/><input value={queryInput} maxLength={120} onChange={(event) => setQueryInput(event.target.value)} placeholder="Search program name or description"/></label>
          <select aria-label="Filter by program status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <button className="button secondary" type="submit">Search</button>
          <button className="loyalty-clear-button" type="button" onClick={() => { setQueryInput(''); setQuery(''); setStatus(''); }}>Clear filters</button>
        </form>

        <div className="loyalty-table-wrap">
          <table className="loyalty-table">
            <thead><tr><th>Program</th><th>Earning Rule</th><th>Redemption Rule</th><th>Status</th><th>Last Updated</th><th>Actions</th></tr></thead>
            <tbody>
              {loading
                ? Array.from({ length: 4 }, (_, index) => <tr key={`skeleton-${index}`}><td colSpan="6"><span className="loyalty-row-skeleton"/></td></tr>)
                : rows.length
                  ? rows.map((program) => (
                    <tr key={program.id}>
                      <td><strong>{program.name}</strong><small>{program.description || 'No description provided'}</small></td>
                      <td>{program.points_per_100_spent} points per 100 currency units spent</td>
                      <td>{program.minimum_redemption_points.toLocaleString()} points minimum<br/><small>{program.redemption_value_per_100_points} currency units per 100 points</small></td>
                      <td><span className={`loyalty-status ${program.is_active ? 'active' : 'inactive'}`}><i/>{program.is_active ? 'Active' : 'Inactive'}</span></td>
                      <td>{formatDate(program.updated_at)}</td>
                      <td><div className="loyalty-row-actions">
                        {canEdit && <>
                          <button type="button" className="loyalty-edit-button" disabled={updatingProgramId !== null} onClick={() => openEdit(program)}><Pencil size={14}/> Edit</button>
                          <button type="button" className="loyalty-toggle-button" disabled={updatingProgramId !== null} onClick={() => void toggleActive(program)}>{updatingProgramId === program.id ? 'Saving…' : program.is_active ? 'Deactivate' : 'Activate'}</button>
                        </>}
                        {!canEdit && <span className="loyalty-read-only">View only</span>}
                      </div></td>
                    </tr>
                  ))
                  : <tr><td colSpan="6" className="loyalty-empty-state">{error ? 'Loyalty programs could not be loaded.' : 'No loyalty programs found. Add one to get started.'}</td></tr>}
            </tbody>
          </table>
        </div>
        <footer className="loyalty-pagination">
          <label>Rows per page
            <select value={pagination.pageSize} onChange={(event) => setPagination((current) => ({ ...current, page: 1, pageSize: Number(event.target.value) }))}>
              {[10, 20, 50].map((size) => <option value={size} key={size}>{size}</option>)}
            </select>
          </label>
          <span>{pagination.total ? `${(pagination.page - 1) * pagination.pageSize + 1}–${Math.min(pagination.page * pagination.pageSize, pagination.total)} of ${pagination.total}` : '0 programs'}</span>
          <div>
            <button type="button" aria-label="Previous page" disabled={pagination.page <= 1 || loading} onClick={() => void load(pagination.page - 1)}><ChevronLeft size={17}/></button>
            <strong>{pagination.page}</strong>
            <button type="button" aria-label="Next page" disabled={pagination.page * pagination.pageSize >= pagination.total || loading} onClick={() => void load(pagination.page + 1)}><ChevronRight size={17}/></button>
          </div>
        </footer>
      </section>}

      {activeTab === 'customers' && (
        <section className="loyalty-program-panel loyalty-customer-panel">
          <div className="loyalty-panel-heading">
            <div><h2>Customer Points</h2><p>Review balances, award or deduct points, and inspect the audited points history.</p></div>
            <span><Users size={15}/>{customerPagination.total} customers</span>
          </div>
          <form className="loyalty-filters" onSubmit={(event) => { event.preventDefault(); setCustomerQuery(customerQueryInput.trim()); }}>
            <label className="loyalty-search"><Search size={16}/><input value={customerQueryInput} maxLength={120} onChange={(event) => setCustomerQueryInput(event.target.value)} placeholder="Search customer name or email"/></label>
            <button className="button secondary" type="submit">Search</button>
            <button className="loyalty-clear-button" type="button" onClick={() => { setCustomerQueryInput(''); setCustomerQuery(''); }}>Clear filters</button>
            <button className="button secondary" type="button" onClick={() => setCustomerReload((current) => current + 1)} disabled={customersLoading}><RefreshCw size={14}/> Refresh</button>
          </form>
          {customerError && <div className="alert error loyalty-customer-error" role="alert">{customerError}<button type="button" onClick={() => setCustomerError('')}>Dismiss</button></div>}
          <div className="loyalty-table-wrap">
            <table className="loyalty-table">
              <thead><tr><th>Customer</th><th>Account Created</th><th>Points Balance</th><th>Actions</th></tr></thead>
              <tbody>
                {customersLoading
                  ? Array.from({ length: 3 }, (_, index) => <tr key={`customer-skeleton-${index}`}><td colSpan="4"><span className="loyalty-row-skeleton"/></td></tr>)
                  : customers.length
                    ? customers.map((customer) => (
                      <tr key={customer.id}>
                        <td><strong>{customer.full_name || 'Customer'}</strong><small>{customer.email}</small></td>
                        <td>{formatDate(customer.created_at)}</td>
                        <td><strong>{Number(customer.points_balance || 0).toLocaleString()} points</strong></td>
                        <td><div className="loyalty-row-actions">
                          <button type="button" onClick={() => void openHistory(customer)}>Points History</button>
                          {canAdjust && <button type="button" className="loyalty-adjust-button" onClick={() => openAdjustment(customer)}>Adjust Points</button>}
                          {!canAdjust && <span className="loyalty-read-only">View only</span>}
                        </div></td>
                      </tr>
                    ))
                    : <tr><td colSpan="4" className="loyalty-empty-state">{customerError ? 'Customer points could not be loaded.' : 'No customers found.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="loyalty-pagination">
            <label>Rows per page
              <select value={customerPagination.pageSize} onChange={(event) => setCustomerPagination((current) => ({ ...current, page: 1, pageSize: Number(event.target.value) }))}>
                {[10, 20, 50].map((size) => <option value={size} key={size}>{size}</option>)}
              </select>
            </label>
            <span>{customerPagination.total ? `${(customerPagination.page - 1) * customerPagination.pageSize + 1}–${Math.min(customerPagination.page * customerPagination.pageSize, customerPagination.total)} of ${customerPagination.total}` : '0 customers'}</span>
            <div>
              <button type="button" aria-label="Previous customer page" disabled={customerPagination.page <= 1 || customersLoading} onClick={() => void loadCustomers(customerPagination.page - 1)}><ChevronLeft size={17}/></button>
              <strong>{customerPagination.page}</strong>
              <button type="button" aria-label="Next customer page" disabled={customerPagination.page * customerPagination.pageSize >= customerPagination.total || customersLoading} onClick={() => void loadCustomers(customerPagination.page + 1)}><ChevronRight size={17}/></button>
            </div>
          </footer>
        </section>
      )}

      <aside className="loyalty-policy-notice"><ShieldCheck size={18}/><span>Program rules are saved for reference. Point balances change only through permission-controlled, audited admin adjustments; automatic earning and checkout redemption are not enabled.</span></aside>

      {modal && (
        <div className="overlay loyalty-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeModal()}>
          <section className="modal loyalty-modal" role="dialog" aria-modal="true" aria-labelledby="loyalty-modal-title">
            <div className="modal-head">
              <div><h2 id="loyalty-modal-title">{modal.mode === 'edit' ? 'Edit Loyalty Program' : 'Add Loyalty Program'}</h2><p>Set the program terms. Changes are saved to the platform database.</p></div>
              <button className="icon-button" type="button" onClick={closeModal} disabled={saving} aria-label="Close dialog"><X size={18}/></button>
            </div>
            <form onSubmit={saveProgram}>
              <div className="modal-body loyalty-form-grid">
                <label className="loyalty-form-wide"><span>Program name <b>*</b></span><input name="name" required minLength={2} maxLength={120} value={form.name} onChange={updateField} placeholder="e.g. EventHub Rewards"/></label>
                <label className="loyalty-form-wide"><span>Description</span><textarea name="description" rows="3" maxLength={1000} value={form.description} onChange={updateField} placeholder="Describe who can participate and how the program works."/></label>
                <label><span>Points per 100 spent <b>*</b></span><input name="points_per_100_spent" type="number" min="1" max="1000000" step="1" required value={form.points_per_100_spent} onChange={updateField}/><small>Points awarded for each 100 currency units spent.</small></label>
                <label><span>Minimum redemption points <b>*</b></span><input name="minimum_redemption_points" type="number" min="1" max="1000000000" step="1" required value={form.minimum_redemption_points} onChange={updateField}/><small>Minimum points required for a redemption.</small></label>
                <label><span>Value per 100 points <b>*</b></span><input name="redemption_value_per_100_points" type="number" min="0.01" max="1000000" step="0.01" required value={form.redemption_value_per_100_points} onChange={updateField}/><small>Discount value in currency units.</small></label>
                <label className="loyalty-active-toggle"><input name="is_active" type="checkbox" checked={form.is_active} onChange={updateField}/><span>Program is active</span></label>
              </div>
              <div className="loyalty-form-note">Saving this policy does not grant points or change any customer account balance.</div>
              {error && <div className="alert error loyalty-modal-error" role="alert">{error}</div>}
              <div className="modal-foot">
                <button className="button secondary" type="button" onClick={closeModal} disabled={saving}>Cancel</button>
                {canSubmit && <button className="button" type="submit" disabled={saving}>{saving ? 'Saving…' : modal.mode === 'edit' ? 'Save Changes' : 'Create Program'}</button>}
              </div>
            </form>
          </section>
        </div>
      )}

      {pointsModal?.mode === 'adjust' && (
        <div className="overlay loyalty-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && closePointsModal()}>
          <section className="modal loyalty-points-modal" role="dialog" aria-modal="true" aria-labelledby="loyalty-points-title">
            <div className="modal-head">
              <div><h2 id="loyalty-points-title">Adjust Customer Points</h2><p>{pointsModal.customer.full_name} · Current balance {Number(pointsModal.customer.points_balance || 0).toLocaleString()} points</p></div>
              <button className="icon-button" type="button" onClick={closePointsModal} disabled={pointsSaving} aria-label="Close dialog"><X size={18}/></button>
            </div>
            <form onSubmit={submitAdjustment}>
              <div className="modal-body loyalty-form-grid">
                <label><span>Adjustment <b>*</b></span><select value={pointsForm.direction} onChange={(event) => setPointsForm((current) => ({ ...current, direction: event.target.value }))}><option value="award">Award points</option><option value="deduct">Deduct points</option></select></label>
                <label><span>Points <b>*</b></span><input type="number" min="1" max="1000000000" step="1" required value={pointsForm.points} onChange={(event) => setPointsForm((current) => ({ ...current, points: event.target.value }))}/></label>
                <label className="loyalty-form-wide"><span>Reason <b>*</b></span><textarea rows="3" minLength={3} maxLength={500} required value={pointsForm.reason} onChange={(event) => setPointsForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Record why this adjustment is being made."/></label>
              </div>
              <div className="loyalty-form-note">The balance change and reason are recorded in the loyalty history and administrator audit log. Point deductions cannot exceed the current balance.</div>
              {pointsError && <div className="alert error loyalty-modal-error" role="alert">{pointsError}</div>}
              <div className="modal-foot">
                <button className="button secondary" type="button" onClick={closePointsModal} disabled={pointsSaving}>Cancel</button>
                <button className="button" type="submit" disabled={pointsSaving || !canAdjust}>{pointsSaving ? 'Saving…' : 'Save Adjustment'}</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {pointsModal?.mode === 'history' && (
        <div className="overlay loyalty-modal-overlay" onMouseDown={(event) => event.target === event.currentTarget && closePointsModal()}>
          <section className="modal loyalty-points-modal loyalty-history-modal" role="dialog" aria-modal="true" aria-labelledby="loyalty-history-title">
            <div className="modal-head">
              <div><h2 id="loyalty-history-title">Points History</h2><p>{pointsModal.customer.full_name} · Current balance {Number(pointsModal.customer.points_balance || 0).toLocaleString()} points</p></div>
              <button className="icon-button" type="button" onClick={closePointsModal} aria-label="Close dialog"><X size={18}/></button>
            </div>
            {pointsError && <div className="alert error loyalty-modal-error" role="alert">{pointsError}</div>}
            <div className="loyalty-history-table-wrap">
              <table className="loyalty-table">
                <thead><tr><th>Date</th><th>Change</th><th>Balance</th><th>Reason</th><th>Admin</th></tr></thead>
                <tbody>
                  {transactionsLoading
                    ? <tr><td colSpan="5" className="loyalty-empty-state">Loading points history…</td></tr>
                    : transactions.length
                      ? transactions.map((transaction) => (
                        <tr key={transaction.id}>
                          <td>{formatDateTime(transaction.created_at)}</td>
                          <td><strong className={transaction.points_delta > 0 ? 'loyalty-points-increase' : 'loyalty-points-decrease'}>{transaction.points_delta > 0 ? '+' : ''}{transaction.points_delta.toLocaleString()}</strong></td>
                          <td>{transaction.balance_after.toLocaleString()}</td>
                          <td>{transaction.reason}</td>
                          <td>{transaction.actor_id ? `Admin #${transaction.actor_id}` : 'Admin'}</td>
                        </tr>
                      ))
                      : <tr><td colSpan="5" className="loyalty-empty-state">No point adjustments have been recorded.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="loyalty-history-pagination">
              <span>{transactionsPagination.total} adjustments</span>
              <div>
                <button type="button" aria-label="Previous history page" disabled={transactionsLoading || transactionsPagination.page <= 1} onClick={() => void openHistory(pointsModal.customer, transactionsPagination.page - 1)}><ChevronLeft size={17}/></button>
                <strong>{transactionsPagination.page}</strong>
                <button type="button" aria-label="Next history page" disabled={transactionsLoading || transactionsPagination.page * transactionsPagination.pageSize >= transactionsPagination.total} onClick={() => void openHistory(pointsModal.customer, transactionsPagination.page + 1)}><ChevronRight size={17}/></button>
              </div>
            </div>
            {canAdjust && <div className="modal-foot"><button className="button" type="button" onClick={() => openAdjustment(pointsModal.customer)}>Adjust Points</button></div>}
          </section>
        </div>
      )}
    </section>
  );
}
