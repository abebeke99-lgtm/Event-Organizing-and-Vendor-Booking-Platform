import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive, BadgeCheck, BriefcaseBusiness, Check, ChevronLeft, ChevronRight,
  Eye, Image as ImageIcon, LoaderCircle, Pencil, Plus, RefreshCw, Search, ShieldCheck,
  Star, Tag, Trash2, Upload, X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import './adminServiceManagement.css';

const PAGE_SIZE = 10;
const SERVICE_TABS = [
  { id: 'all', label: 'All Services', summary: 'total' },
  { id: 'pending', label: 'Pending', summary: 'pending' },
  { id: 'approved', label: 'Approved', summary: 'approved' },
  { id: 'rejected', label: 'Rejected', summary: 'rejected' },
  { id: 'featured', label: 'Featured', summary: 'featured' },
  { id: 'categories', label: 'Categories' },
];
const EMPTY_SUMMARY = { total: 0, pending: 0, approved: 0, rejected: 0, featured: 0 };
const CATEGORY_PAGE_SIZE = 100;

function messageFrom(error, fallback) {
  return error?.response?.data?.message || error?.response?.data?.error || error?.message || fallback;
}

function serviceLoadFailure(error, resource) {
  const status = Number(error?.response?.status);
  if (status === 401) {
    return { status, message: 'Your administrator session has expired. Sign in again, then retry.' };
  }
  if (status === 403) {
    const requiredPermission = error?.response?.data?.requiredPermission;
    const message = requiredPermission
      ? `Access denied. The ${requiredPermission} permission is required.`
      : error?.response?.data?.message || 'Access denied. You do not have permission to view this data.';
    return { status, message };
  }
  if (status >= 500) {
    return { status, message: `Service ${resource} could not be loaded because of a server error. Please retry.` };
  }
  return { status: status || null, message: messageFrom(error, `Could not load service ${resource}.`) };
}

function serviceTabFromUrl() {
  const tab = new URLSearchParams(window.location.search).get('tab');
  return SERVICE_TABS.some((entry) => entry.id === tab) ? tab : 'all';
}

function priceLabel(price, currency = 'ETB') {
  if (price === null || price === undefined || price === '') return 'Custom quote';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: String(currency || 'ETB').trim() }).format(Number(price));
  } catch {
    return `${currency || 'ETB'} ${Number(price).toLocaleString()}`;
  }
}

function dateLabel(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function StatusBadge({ service }) {
  if (service.status === 'archived') return <span className="asm-status archived">Archived</span>;
  const status = service.approval_status || 'pending';
  const label = status.charAt(0).toUpperCase() + status.slice(1);
  return <span className={`asm-status ${status}`}>{label}</span>;
}

function ServiceImage({ src, alt = '', className = '' }) {
  const [objectUrl, setObjectUrl] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let nextUrl = '';
    setObjectUrl('');
    setFailed(false);
    if (!src) return undefined;
    apiClient.get(src, { responseType: 'blob' })
      .then(({ data }) => {
        nextUrl = URL.createObjectURL(data);
        if (active) setObjectUrl(nextUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      if (nextUrl) URL.revokeObjectURL(nextUrl);
    };
  }, [src]);

  return objectUrl
    ? <img className={className} src={objectUrl} alt={alt}/>
    : <span className={`${className} asm-image-placeholder`} aria-label={failed ? 'Service image unavailable' : 'No service image'}>
      {failed ? <ImageIcon size={18}/> : <BriefcaseBusiness size={18}/>}
    </span>;
}

function Dialog({ title, onClose, children, className = '' }) {
  useEffect(() => {
    function closeOnEscape(event) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  return <div className="asm-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className={`asm-dialog ${className}`} role="dialog" aria-modal="true" aria-label={title}>
      <header className="asm-dialog-head"><h2>{title}</h2><button className="asm-icon-button" type="button" onClick={onClose} aria-label="Close dialog"><X size={18}/></button></header>
      {children}
    </section>
  </div>;
}

function ServiceSkeleton() {
  return <div className="asm-skeleton-list" role="status" aria-label="Loading services">
    {Array.from({ length: 5 }, (_, index) => <span key={index}/>)}
  </div>;
}

function sortButton(label, column, sortBy, sortDirection, onSort) {
  return <button type="button" className="asm-sort-button" onClick={() => onSort(column)}>{label}
    {sortBy === column && <span aria-hidden="true">{sortDirection === 'asc' ? ' ↑' : ' ↓'}</span>}
  </button>;
}

export default function AdminServiceManagement({ user }) {
  const canView = hasAdminPermission(user, 'services.view');
  const canCreate = hasAdminPermission(user, 'services.create');
  const canEdit = hasAdminPermission(user, 'services.edit');
  const canApprove = hasAdminPermission(user, 'services.approve');
  const canReject = hasAdminPermission(user, 'services.reject');
  const canFeature = hasAdminPermission(user, 'services.publish');
  const canDelete = hasAdminPermission(user, 'services.delete');
  const canViewCategories = hasAdminPermission(user, 'categories.view');
  const canCreateCategories = hasAdminPermission(user, 'categories.create');
  const canEditCategories = hasAdminPermission(user, 'categories.edit');
  const canDeleteCategories = hasAdminPermission(user, 'categories.delete');

  const [activeTab, setActiveTab] = useState(serviceTabFromUrl);
  const [services, setServices] = useState([]);
  const [summary, setSummary] = useState(null);
  const [pagination, setPagination] = useState({ page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 0 });
  const [serviceLoading, setServiceLoading] = useState(true);
  const [categories, setCategories] = useState([]);
  const [categoryLoading, setCategoryLoading] = useState(false);
  const [options, setOptions] = useState({ statuses: [], providers: [], categories: [] });
  const [requestErrors, setRequestErrors] = useState({ services: null, options: null });
  const [categorySearchInput, setCategorySearchInput] = useState('');
  const [categorySearch, setCategorySearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [sortBy, setSortBy] = useState('created_at');
  const [sortDirection, setSortDirection] = useState('desc');
  const [serviceError, setServiceError] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [serviceDialog, setServiceDialog] = useState(null);
  const [serviceForm, setServiceForm] = useState({ title: '', description: '', categoryId: '', vendorId: '', price: '', currency: 'ETB' });
  const [serviceImageFile, setServiceImageFile] = useState(null);
  const [serviceImageError, setServiceImageError] = useState('');
  const [serviceImagePreview, setServiceImagePreview] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [categoryDialog, setCategoryDialog] = useState(null);
  const [categoryForm, setCategoryForm] = useState({ name: '', description: '', display_order: '0' });
  const [categoryFormError, setCategoryFormError] = useState('');
  const tabRefs = useRef({});

  const loadServiceOptions = useCallback(async () => {
    if (!canView) return;
    setRequestErrors((current) => ({ ...current, options: null }));
    try {
      const response = await apiClient.get('/admin/services/options');
      setOptions({
        statuses: Array.isArray(response.data?.statuses) ? response.data.statuses : [],
        providers: Array.isArray(response.data?.providers) ? response.data.providers : [],
        categories: Array.isArray(response.data?.categories) ? response.data.categories : [],
      });
    } catch (error) {
      setRequestErrors((current) => ({ ...current, options: serviceLoadFailure(error, 'filter options') }));
    }
  }, [canView]);

  const loadServices = useCallback(async (requestedPage = 1) => {
    setServiceLoading(true);
    setRequestErrors((current) => ({ ...current, services: null }));
    try {
      const params = {
        page: requestedPage,
        pageSize: PAGE_SIZE,
        sortBy,
        sortDirection,
      };
      if (search) params.q = search;
      if (categoryFilter) params.categoryId = categoryFilter;
      if (activeTab === 'pending' || activeTab === 'approved' || activeTab === 'rejected') params.status = activeTab;
      if (activeTab === 'featured') params.featured = true;
      if (activeTab === 'all' && statusFilter) params.status = statusFilter;
      if (minPrice !== '') params.minPrice = minPrice;
      if (maxPrice !== '') params.maxPrice = maxPrice;
      const response = await apiClient.get('/admin/services', { params });
      const payload = response.data || {};
      const page = Number(payload.page ?? payload.pagination?.page ?? requestedPage);
      const pageSize = Number(payload.pageSize ?? payload.pagination?.pageSize ?? PAGE_SIZE);
      const total = Number(payload.total ?? payload.pagination?.total ?? 0);
      setServices(Array.isArray(payload.items) ? payload.items : Array.isArray(payload.data) ? payload.data : []);
      setPagination({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
      setSummary({ ...EMPTY_SUMMARY, ...(payload.summary || {}) });
    } catch (error) {
      setRequestErrors((current) => ({ ...current, services: serviceLoadFailure(error, 'list') }));
      setServices([]);
      setSummary(null);
    } finally {
      setServiceLoading(false);
    }
  }, [activeTab, categoryFilter, maxPrice, minPrice, search, sortBy, sortDirection, statusFilter]);

  const loadCategories = useCallback(async () => {
    if (!canViewCategories) return;
    setCategoryLoading(true);
    setCategoryError('');
    try {
      const response = await apiClient.get('/admin/categories', {
        params: {
          page: 1,
          pageSize: CATEGORY_PAGE_SIZE,
          sortBy: 'name',
          sortDirection: 'asc',
          ...(categorySearch ? { q: categorySearch } : {}),
        },
      });
      setCategories(Array.isArray(response.data?.data) ? response.data.data : []);
    } catch (error) {
      setCategoryError(messageFrom(error, 'Could not load service categories.'));
      setCategories([]);
    } finally {
      setCategoryLoading(false);
    }
  }, [canViewCategories, categorySearch]);

  useEffect(() => {
    const syncTab = () => setActiveTab(serviceTabFromUrl());
    window.addEventListener('popstate', syncTab);
    return () => window.removeEventListener('popstate', syncTab);
  }, []);

  useEffect(() => {
    const nextUrl = new URL(window.location.href);
    if (nextUrl.searchParams.get('tab') !== activeTab) {
      nextUrl.searchParams.set('tab', activeTab);
      window.history.replaceState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    }
  }, [activeTab]);

  useEffect(() => {
    if (activeTab === 'categories') {
      void loadCategories();
      void loadServices(1);
    } else {
      void loadServices(1);
    }
  }, [activeTab, loadCategories, loadServices]);

  useEffect(() => {
    void loadServiceOptions();
  }, [loadServiceOptions]);

  useEffect(() => {
    if (!serviceImageFile) {
      setServiceImagePreview('');
      return undefined;
    }
    const url = URL.createObjectURL(serviceImageFile);
    setServiceImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [serviceImageFile]);

  function navigateTab(tab, focus = false) {
    if (!SERVICE_TABS.some((entry) => entry.id === tab)) return;
    setActiveTab(tab);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('tab', tab);
    window.history.pushState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
    if (focus) window.requestAnimationFrame(() => tabRefs.current[tab]?.focus());
  }

  function handleTabKeyDown(event, index) {
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % SERVICE_TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + SERVICE_TABS.length) % SERVICE_TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = SERVICE_TABS.length - 1;
    else return;
    event.preventDefault();
    navigateTab(SERVICE_TABS[nextIndex].id, true);
  }

  function submitSearch(event) {
    event.preventDefault();
    setSearch(searchInput.trim());
    setServiceError('');
    setServiceLoadError('');
  }

  function clearFilters() {
    setSearchInput('');
    setSearch('');
    setCategoryFilter('');
    setStatusFilter('');
    setMinPrice('');
    setMaxPrice('');
    setServiceError('');
    setServiceLoadError('');
  }

  function changeSort(column) {
    setSortDirection((current) => sortBy === column && current === 'asc' ? 'desc' : 'asc');
    setSortBy(column);
  }

  async function refreshAfterMutation() {
    await Promise.all([loadServices(1), loadServiceOptions()]);
    if (activeTab === 'categories') await loadCategories();
  }

  async function openDetails(service) {
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    setServiceDialog({ kind: 'details', id: service.id });
    try {
      const response = await apiClient.get(`/admin/services/${service.id}`);
      setDetail(response.data?.data || null);
    } catch (error) {
      setDetailError(messageFrom(error, 'Could not load service details.'));
    } finally {
      setDetailLoading(false);
    }
  }

  function openServiceEditor(service = null) {
    setServiceError('');
    setServiceImageError('');
    setServiceImageFile(null);
    setServiceForm(service ? {
      title: service.title || '',
      description: service.description || '',
      categoryId: service.category_id ? String(service.category_id) : '',
      vendorId: String(service.vendor_id || ''),
      price: service.price === null || service.price === undefined ? '' : String(service.price),
      currency: service.currency || 'ETB',
    } : { title: '', description: '', categoryId: '', vendorId: '', price: '', currency: 'ETB' });
    setServiceDialog({ kind: service ? 'edit' : 'create', service });
  }

  async function saveService(event) {
    event.preventDefault();
    if (serviceImageError) {
      setServiceError(serviceImageError);
      return;
    }
    if (!serviceForm.title.trim() || serviceForm.title.trim().length < 2) {
      setServiceError('Enter a service name with at least 2 characters.');
      return;
    }
    if (serviceDialog?.kind === 'create' && !serviceForm.vendorId) {
      setServiceError('Choose a provider for this service.');
      return;
    }
    const body = {
      title: serviceForm.title.trim(),
      description: serviceForm.description.trim(),
      categoryId: serviceForm.categoryId ? Number(serviceForm.categoryId) : null,
      price: serviceForm.price === '' ? null : Number(serviceForm.price),
      currency: serviceForm.currency.trim().toUpperCase(),
    };
    if (serviceDialog.kind === 'create') body.vendorId = Number(serviceForm.vendorId);
    else if (String(serviceDialog.service.category_id || '') === serviceForm.categoryId) delete body.categoryId;
    setBusy(true);
    setServiceError('');
    try {
      let serviceId = serviceDialog.service?.id;
      if (serviceDialog.kind === 'create') {
        const response = await apiClient.post('/admin/services', body);
        serviceId = response.data?.data?.id;
      } else {
        await apiClient.patch(`/admin/services/${serviceId}`, body);
      }
      if (serviceImageFile && serviceId) {
        try {
          await apiClient.put(`/admin/services/${serviceId}/image`, serviceImageFile, {
            headers: { 'Content-Type': serviceImageFile.type },
            params: { filename: serviceImageFile.name },
          });
        } catch (error) {
          setNotice('Service saved, but its image could not be uploaded.');
          setServiceError(messageFrom(error, 'Service image upload failed.'));
          setServiceDialog(null);
          await refreshAfterMutation();
          return;
        }
      }
      setNotice(serviceDialog.kind === 'create' ? 'Service created and submitted for review.' : 'Service changes saved.');
      setServiceDialog(null);
      await refreshAfterMutation();
    } catch (error) {
      setServiceError(messageFrom(error, 'Could not save this service.'));
    } finally {
      setBusy(false);
    }
  }

  async function runServiceAction() {
    if (!confirmation) return;
    const { kind, service } = confirmation;
    setBusy(true);
    setServiceError('');
    try {
      if (kind === 'approve') {
        await apiClient.post(`/admin/services/${service.id}/approve`);
        setNotice(`${service.title} approved.`);
      } else if (kind === 'reject') {
        if (rejectionReason.trim().length < 5) {
          setServiceError('Provide a rejection reason with at least 5 characters.');
          return;
        }
        await apiClient.post(`/admin/services/${service.id}/reject`, { reason: rejectionReason.trim() });
        setNotice(`${service.title} rejected.`);
      } else if (kind === 'reconsider') {
        await apiClient.post(`/admin/services/${service.id}/reconsider`);
        setNotice(`${service.title} returned to pending review.`);
      } else if (kind === 'archive') {
        await apiClient.delete(`/admin/services/${service.id}`);
        setNotice(`${service.title} archived. Booking and payment history was preserved.`);
      }
      setConfirmation(null);
      setRejectionReason('');
      await refreshAfterMutation();
    } catch (error) {
      setServiceError(messageFrom(error, 'The service action could not be completed.'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleFeatured(service) {
    setBusy(true);
    setServiceError('');
    try {
      const isFeatured = !service.is_featured;
      await apiClient.patch(`/admin/services/${service.id}/featured`, { is_featured: isFeatured });
      setNotice(isFeatured ? `${service.title} added to featured services.` : `${service.title} removed from featured services.`);
      await refreshAfterMutation();
    } catch (error) {
      setServiceError(messageFrom(error, 'Featured status could not be updated.'));
    } finally {
      setBusy(false);
    }
  }

  function openCategoryEditor(category = null) {
    setCategoryFormError('');
    setCategoryForm(category ? {
      name: category.name || '',
      description: category.description || '',
      display_order: String(category.display_order ?? 0),
    } : { name: '', description: '', display_order: '0' });
    setCategoryDialog({ kind: category ? 'edit' : 'create', category });
  }

  async function saveCategory(event) {
    event.preventDefault();
    const name = categoryForm.name.trim();
    if (name.length < 3) {
      setCategoryFormError('Category names must contain at least 3 characters.');
      return;
    }
    const duplicate = categories.some((category) => category.name.trim().toLowerCase() === name.toLowerCase()
      && category.id !== categoryDialog.category?.id);
    if (duplicate) {
      setCategoryFormError('A category with this name already exists.');
      return;
    }
    setBusy(true);
    setCategoryFormError('');
    try {
      const body = {
        name,
        description: categoryForm.description.trim() || null,
        display_order: Number(categoryForm.display_order || 0),
      };
      if (categoryDialog.kind === 'create') await apiClient.post('/admin/categories', body);
      else await apiClient.patch(`/admin/categories/${categoryDialog.category.id}`, body);
      setCategoryDialog(null);
      setNotice(categoryDialog.kind === 'create' ? 'Category created.' : 'Category updated.');
      await loadCategories();
    } catch (error) {
      setCategoryFormError(messageFrom(error, 'Could not save the category.'));
    } finally {
      setBusy(false);
    }
  }

  async function toggleCategory(category) {
    setBusy(true);
    setCategoryError('');
    try {
      await apiClient.patch(`/admin/categories/${category.id}/status`, { is_active: !category.is_active });
      setNotice(category.is_active ? `${category.name} deactivated.` : `${category.name} activated.`);
      await loadCategories();
    } catch (error) {
      setCategoryError(messageFrom(error, 'Category status could not be updated.'));
    } finally {
      setBusy(false);
    }
  }

  async function deleteCategory() {
    if (confirmation?.kind !== 'delete-category') return;
    setBusy(true);
    setCategoryError('');
    try {
      await apiClient.delete(`/admin/categories/${confirmation.category.id}`);
      setNotice(`${confirmation.category.name} deleted.`);
      setConfirmation(null);
      await loadCategories();
    } catch (error) {
      setCategoryError(messageFrom(error, 'This category cannot be deleted while it is in use.'));
    } finally {
      setBusy(false);
    }
  }

  const visibleCategories = categories;
  const activeServiceCategoryOptions = options.categories || [];
  const tabPanelId = `asm-panel-${activeTab}`;
  const requestErrorMessages = [...new Set(Object.values(requestErrors)
    .filter(Boolean)
    .map(({ message }) => message))];
  const summaryCount = (key) => serviceLoading
    ? <span className="asm-count-skeleton" aria-label="Loading service count"/>
    : summary ? Number(summary[key] || 0).toLocaleString() : '—';
  const tabCount = (key) => serviceLoading
    ? <span className="asm-count-skeleton small" aria-label="Loading tab count"/>
    : summary ? Number(summary[key] || 0).toLocaleString() : '—';

  if (!canView) {
    return <section className="asm-page"><div className="asm-alert error" role="alert">You do not have permission to view Service Management.</div></section>;
  }

  return <div className="asm-page">
    <header className="asm-page-header">
      <div><p className="asm-eyebrow">ADMINISTRATION</p><h1>Service Management</h1><p>Manage, review, organize, and monitor platform services.</p></div>
      {canCreate && <button className="asm-primary-button" type="button" onClick={() => openServiceEditor()}><Plus size={16}/> Add Service</button>}
    </header>

    {notice && <div className="asm-alert success" role="status">{notice}<button type="button" aria-label="Dismiss notification" onClick={() => setNotice('')}><X size={15}/></button></div>}
    {requestErrorMessages.length > 0 && <div className="asm-alert error" role="alert">
      <div><strong>Some Service Management data could not be loaded.</strong>
        <ul>{requestErrorMessages.map((message) => <li key={message}>{message}</li>)}</ul>
      </div>
      <button type="button" onClick={() => void Promise.all([loadServices(1), loadServiceOptions()])}>Retry</button>
    </div>}
    {serviceError && !['create', 'edit'].includes(serviceDialog?.kind) && <div className="asm-alert error" role="alert">{serviceError}<button type="button" aria-label="Dismiss error" onClick={() => setServiceError('')}><X size={15}/></button></div>}

    <section className="asm-stat-grid" aria-label="Service statistics">
      <article><span className="asm-stat-icon blue"><BriefcaseBusiness size={18}/></span><div><span>Total Services</span><strong>{summaryCount('total')}</strong></div></article>
      <article><span className="asm-stat-icon green"><BadgeCheck size={18}/></span><div><span>Approved Services</span><strong>{summaryCount('approved')}</strong></div></article>
      <article><span className="asm-stat-icon orange"><LoaderCircle size={18}/></span><div><span>Pending Services</span><strong>{summaryCount('pending')}</strong></div></article>
      <article><span className="asm-stat-icon red"><X size={18}/></span><div><span>Rejected Services</span><strong>{summaryCount('rejected')}</strong></div></article>
      <article><span className="asm-stat-icon purple"><Star size={18}/></span><div><span>Featured Services</span><strong>{summaryCount('featured')}</strong></div></article>
    </section>

    <div className="asm-tabs-viewport">
      <nav className="asm-tabs" role="tablist" aria-label="Service management sections">
        {SERVICE_TABS.map((tab, index) => <button
          key={tab.id}
          id={`asm-tab-${tab.id}`}
          ref={(element) => { tabRefs.current[tab.id] = element; }}
          type="button"
          role="tab"
          aria-selected={activeTab === tab.id}
          aria-controls={`asm-panel-${tab.id}`}
          tabIndex={activeTab === tab.id ? 0 : -1}
          onClick={() => navigateTab(tab.id)}
          onKeyDown={(event) => handleTabKeyDown(event, index)}
        >{tab.label}{tab.summary && <span className="asm-tab-count">{tabCount(tab.summary)}</span>}</button>)}
      </nav>
    </div>

    {activeTab === 'categories' ? <section id={tabPanelId} className="asm-panel" role="tabpanel" aria-labelledby="asm-tab-categories" tabIndex={0}>
      <div className="asm-section-heading"><div><h2><Tag size={18}/> Service Categories</h2><p>Organize provider services using the platform’s existing categories.</p></div>
        {canViewCategories && canCreateCategories && <button className="asm-primary-button" type="button" onClick={() => openCategoryEditor()}><Plus size={15}/> Add Category</button>}
      </div>
      {!canViewCategories ? <div className="asm-empty"><Tag size={24}/><strong>Category access is restricted</strong><span>You need category view permission to manage this section.</span></div>
        : <><form className="asm-category-search" onSubmit={(event) => { event.preventDefault(); setCategorySearch(categorySearchInput.trim()); }}>
          <label className="asm-search"><Search size={16}/><input aria-label="Search categories" placeholder="Search category name or description" value={categorySearchInput} onChange={(event) => setCategorySearchInput(event.target.value)}/></label>
          <button className="asm-secondary-button" type="submit">Search</button>
          <button className="asm-secondary-button" type="button" onClick={() => { setCategorySearchInput(''); setCategorySearch(''); }}>Clear</button>
        </form>
        {categoryError && <div className="asm-alert error" role="alert">{categoryError}<button type="button" onClick={() => void loadCategories()}>Retry</button></div>}
        <div className="asm-table-scroll"><table className="asm-table">
          <thead><tr><th>Category Name</th><th>Description</th><th>Services</th><th>Status</th><th>Created Date</th><th>Actions</th></tr></thead>
          <tbody>{categoryLoading ? <tr><td colSpan="6"><div className="asm-inline-loading"><span className="asm-spinner"/>Loading categories…</div></td></tr>
            : visibleCategories.length === 0 ? <tr><td colSpan="6"><div className="asm-empty"><Tag size={24}/><strong>No service categories found</strong><span>Try another search or add a category.</span></div></td></tr>
              : visibleCategories.map((category) => <tr key={category.id}>
                <td><strong>{category.name}</strong></td><td className="asm-description-cell">{category.description || '—'}</td>
                <td>{Number(category.service_count || 0).toLocaleString()}</td>
                <td><span className={`asm-status ${category.is_active ? 'approved' : 'archived'}`}>{category.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>{dateLabel(category.created_at)}</td>
                <td><div className="asm-row-actions">
                  {canEditCategories && <button type="button" className="asm-icon-button" disabled={busy} onClick={() => openCategoryEditor(category)} aria-label={`Edit ${category.name}`} title="Edit"><Pencil size={15}/></button>}
                  {canEditCategories && <button type="button" className="asm-icon-button" disabled={busy} onClick={() => void toggleCategory(category)} aria-label={`${category.is_active ? 'Deactivate' : 'Activate'} ${category.name}`} title={category.is_active ? 'Deactivate' : 'Activate'}><ShieldCheck size={15}/></button>}
                  {canDeleteCategories && <button type="button" className="asm-icon-button danger" disabled={busy || Number(category.service_count || 0) + Number(category.vendor_count || 0) + Number(category.event_count || 0) > 0} onClick={() => setConfirmation({ kind: 'delete-category', category })} aria-label={`Delete ${category.name}`} title={Number(category.service_count || 0) + Number(category.vendor_count || 0) + Number(category.event_count || 0) ? 'Category is in use' : 'Delete'}><Trash2 size={15}/></button>}
                </div></td>
              </tr>)}
          </tbody>
        </table></div>
        <p className="asm-table-total">{categories.length.toLocaleString()} categories shown. Categories referenced by existing records cannot be deleted.</p>
        </>}
    </section> : <section id={tabPanelId} className="asm-panel" role="tabpanel" aria-labelledby={`asm-tab-${activeTab}`} tabIndex={0}>
      {activeTab === 'pending' && <div className="asm-section-heading"><div><h2><LoaderCircle size={18}/> Pending Services</h2><p>Review and decide on newly submitted services.</p></div></div>}
      {activeTab === 'approved' && <div className="asm-section-heading"><div><h2><BadgeCheck size={18}/> Approved Services</h2><p>Manage active approved service listings.</p></div></div>}
      {activeTab === 'rejected' && <div className="asm-section-heading"><div><X size={18}/> <h2>Rejected Services</h2><p>Review rejection reasons and reconsider listings.</p></div></div>}
      {activeTab === 'featured' && <div className="asm-section-heading"><div><h2><Star size={18}/> Featured Services</h2><p>Only approved services from active, verified providers may be featured.</p></div></div>}
      {activeTab === 'all' && <div className="asm-section-heading"><div><h2><BriefcaseBusiness size={18}/> All Services</h2><p>Search, filter, and manage registered service listings.</p></div></div>}

      <form className="asm-filters" onSubmit={submitSearch}>
        <label className="asm-search"><Search size={16}/><input aria-label="Search services and providers" placeholder="Search service or provider" value={searchInput} onChange={(event) => setSearchInput(event.target.value)}/></label>
        <select aria-label="Filter by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="">All categories</option>{activeServiceCategoryOptions.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select>
        {activeTab === 'all' && <select aria-label="Filter by approval status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">All statuses</option>{options.statuses.map((status) => <option key={status} value={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</option>)}</select>}
        <label className="asm-price-filter"><span>Min price</span><input aria-label="Minimum price" type="number" min="0" step="0.01" value={minPrice} onChange={(event) => setMinPrice(event.target.value)}/></label>
        <label className="asm-price-filter"><span>Max price</span><input aria-label="Maximum price" type="number" min="0" step="0.01" value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)}/></label>
        <button className="asm-primary-button" type="submit">Search</button>
        <button className="asm-secondary-button" type="button" onClick={clearFilters}>Clear Filters</button>
        <button className="asm-icon-button" type="button" aria-label="Refresh services" title="Refresh" disabled={serviceLoading} onClick={() => void loadServices(pagination.page)}><RefreshCw size={16}/></button>
      </form>

      <div className="asm-table-meta"><span>{pagination.total.toLocaleString()} services</span><span>Page {pagination.page} of {Math.max(pagination.totalPages, 1)}</span></div>
      <div className="asm-table-scroll"><table className="asm-table">
        <thead><tr><th>#</th><th>Service Image</th><th>{sortButton('Service Name', 'title', sortBy, sortDirection, changeSort)}</th><th>{sortButton('Category', 'category', sortBy, sortDirection, changeSort)}</th><th>{sortButton('Provider', 'provider', sortBy, sortDirection, changeSort)}</th><th>{sortButton('Price', 'price', sortBy, sortDirection, changeSort)}</th><th>{sortButton('Status', 'status', sortBy, sortDirection, changeSort)}</th><th>{sortButton('Featured', 'is_featured', sortBy, sortDirection, changeSort)}</th><th>Actions</th></tr></thead>
        <tbody>{serviceLoading ? <tr><td colSpan="9"><ServiceSkeleton/></td></tr>
          : services.length === 0 ? <tr><td colSpan="9"><div className="asm-empty"><BriefcaseBusiness size={24}/><strong>No services found</strong><span>Adjust your filters or add a service to get started.</span></div></td></tr>
            : services.map((service, index) => <tr key={service.id}>
              <td>{(pagination.page - 1) * PAGE_SIZE + index + 1}</td>
              <td><ServiceImage src={service.image} alt={`${service.title} service`} className="asm-service-image"/></td>
              <td><strong>{service.title}</strong>{service.approval_status === 'rejected' && service.rejection_reason && <small className="asm-rejection-preview" title={service.rejection_reason}>Rejected {dateLabel(service.reviewed_at)} · reason recorded</small>}</td>
              <td>{service.category || '—'}</td><td><span>{service.business_name || service.provider_name || '—'}</span><small>{service.provider_name && service.business_name !== service.provider_name ? service.provider_name : ''}</small></td>
              <td>{priceLabel(service.price, service.currency)}</td><td><StatusBadge service={service}/></td>
              <td><span className={`asm-featured ${service.is_featured ? 'on' : ''}`}>{service.is_featured ? 'Featured' : '—'}</span></td>
              <td><div className="asm-row-actions">
                <button type="button" className="asm-icon-button" disabled={busy} onClick={() => void openDetails(service)} aria-label={`View ${service.title}`} title="View details"><Eye size={15}/></button>
                {canEdit && service.status !== 'archived' && <button type="button" className="asm-icon-button" disabled={busy} onClick={() => openServiceEditor(service)} aria-label={`Edit ${service.title}`} title="Edit"><Pencil size={15}/></button>}
                {canApprove && service.status !== 'archived' && ['pending', 'rejected'].includes(service.approval_status) && <button type="button" className="asm-icon-button success" disabled={busy} onClick={() => setConfirmation({ kind: 'approve', service })} aria-label={`Approve ${service.title}`} title="Approve"><Check size={15}/></button>}
                {canReject && service.status !== 'archived' && service.approval_status === 'pending' && <button type="button" className="asm-icon-button danger" disabled={busy} onClick={() => { setRejectionReason(''); setConfirmation({ kind: 'reject', service }); }} aria-label={`Reject ${service.title}`} title="Reject"><X size={15}/></button>}
                {canApprove && service.approval_status === 'rejected' && service.status !== 'archived' && <button type="button" className="asm-icon-button" disabled={busy} onClick={() => setConfirmation({ kind: 'reconsider', service })} aria-label={`Reconsider ${service.title}`} title="Reconsider"><RefreshCw size={15}/></button>}
                {canFeature && service.status !== 'archived' && (service.is_featured || (
                  service.approval_status === 'approved'
                  && service.status === 'active'
                  && service.verification_status === 'verified'
                  && service.provider_status === 'active'
                )) && <button type="button" className={`asm-icon-button ${service.is_featured ? 'featured' : ''}`} disabled={busy} onClick={() => void toggleFeatured(service)} aria-label={`${service.is_featured ? 'Unfeature' : 'Feature'} ${service.title}`} title={service.is_featured ? 'Unfeature' : 'Feature'} aria-pressed={Boolean(service.is_featured)}><Star size={15} fill={service.is_featured ? 'currentColor' : 'none'}/></button>}
                {canDelete && service.status !== 'archived' && <button type="button" className="asm-icon-button danger" disabled={busy} onClick={() => setConfirmation({ kind: 'archive', service })} aria-label={`Delete ${service.title}`} title="Delete"><Archive size={15}/></button>}
              </div></td>
            </tr>)}
        </tbody>
      </table></div>
      <footer className="asm-pagination"><span>{pagination.total ? `${(pagination.page - 1) * PAGE_SIZE + 1}–${Math.min(pagination.page * PAGE_SIZE, pagination.total)} of ${pagination.total}` : '0 services'}</span>
        <div><button type="button" aria-label="Previous services page" disabled={serviceLoading || pagination.page <= 1} onClick={() => void loadServices(pagination.page - 1)}><ChevronLeft size={17}/></button><button type="button" aria-label="Next services page" disabled={serviceLoading || pagination.page >= pagination.totalPages} onClick={() => void loadServices(pagination.page + 1)}><ChevronRight size={17}/></button></div>
      </footer>
    </section>}

    {serviceDialog?.kind === 'create' || serviceDialog?.kind === 'edit' ? <Dialog title={serviceDialog.kind === 'create' ? 'Add Service' : 'Edit Service'} onClose={() => !busy && setServiceDialog(null)} className="asm-editor-dialog">
      <form className="asm-form" onSubmit={saveService}>
        {serviceError && <div className="asm-alert error" role="alert">{serviceError}</div>}
        <label><span>Service Name *</span><input required minLength="2" maxLength="180" value={serviceForm.title} onChange={(event) => setServiceForm((current) => ({ ...current, title: event.target.value }))}/></label>
        <label><span>Description</span><textarea rows="4" maxLength="10000" value={serviceForm.description} onChange={(event) => setServiceForm((current) => ({ ...current, description: event.target.value }))}/></label>
        {serviceDialog.kind === 'create'
          ? <label><span>Provider *</span><select required value={serviceForm.vendorId} onChange={(event) => setServiceForm((current) => ({ ...current, vendorId: event.target.value }))}><option value="">Select a provider</option>{options.providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.business_name} — {provider.provider_name || provider.email}</option>)}</select></label>
          : <label><span>Provider</span><input readOnly value={serviceDialog.service.business_name || serviceDialog.service.provider_name || ''}/></label>}
        <label><span>Service Category</span><select value={serviceForm.categoryId} onChange={(event) => setServiceForm((current) => ({ ...current, categoryId: event.target.value }))}><option value="">No category</option>{activeServiceCategoryOptions.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>
        <div className="asm-form-row"><label><span>Service Price</span><input type="number" min="0" step="0.01" value={serviceForm.price} onChange={(event) => setServiceForm((current) => ({ ...current, price: event.target.value }))}/></label>
          <label><span>Currency</span><input required minLength="3" maxLength="3" pattern="[A-Za-z]{3}" value={serviceForm.currency} onChange={(event) => setServiceForm((current) => ({ ...current, currency: event.target.value }))}/></label>
        </div>
        {canEdit && <label className="asm-upload-field"><span>Service Image <small>JPG, PNG, or WebP; up to 5 MB</small></span><span className="asm-upload-control"><Upload size={16}/><span>{serviceImageFile?.name || 'Choose image'}</span><input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
          const file = event.target.files?.[0] || null;
          if (file && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            setServiceError('Choose a JPG, PNG, or WebP image.');
            setServiceImageError('Choose a JPG, PNG, or WebP image.');
            setServiceImageFile(null);
          } else if (file && file.size > 5 * 1024 * 1024) {
            setServiceError('Service images must be 5 MB or smaller.');
            setServiceImageError('Service images must be 5 MB or smaller.');
            setServiceImageFile(null);
          } else {
            setServiceError('');
            setServiceImageError('');
            setServiceImageFile(file);
          }
        }}/></span></label>}
        {serviceImagePreview ? <img className="asm-editor-preview" src={serviceImagePreview} alt="Selected service image"/> : serviceDialog.kind === 'edit' && serviceDialog.service.image && <ServiceImage src={serviceDialog.service.image} alt={`${serviceDialog.service.title} service`} className="asm-editor-preview"/>}
        <p className="asm-form-note">New services are saved as pending review. Pricing type and availability are not supported by the current service model.</p>
        <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" disabled={busy} onClick={() => setServiceDialog(null)}>Cancel</button><button type="submit" className="asm-primary-button" disabled={busy}>{busy && <span className="asm-spinner"/>}{busy ? 'Saving…' : 'Save Service'}</button></footer>
      </form>
    </Dialog> : null}

    {serviceDialog?.kind === 'details' && <Dialog title="Service Details" onClose={() => setServiceDialog(null)} className="asm-detail-dialog">
      {detailLoading ? <div className="asm-inline-loading"><span className="asm-spinner"/>Loading service details…</div>
        : detailError ? <div className="asm-alert error" role="alert">{detailError}</div>
          : detail && <div className="asm-details">
            <ServiceImage src={detail.image} alt={`${detail.title} service`} className="asm-detail-image"/>
            <section><h3>{detail.title}</h3><div className="asm-detail-badges"><StatusBadge service={detail}/>{detail.is_featured && <span className="asm-featured on">Featured</span>}</div><p>{detail.description || 'No description provided.'}</p></section>
            <dl><div><dt>Category</dt><dd>{detail.category || '—'}</dd></div><div><dt>Provider</dt><dd>{detail.business_name || detail.provider_name}</dd></div>
              <div><dt>Provider Email</dt><dd>{detail.provider_email || '—'}</dd></div><div><dt>Provider Phone</dt><dd>{detail.provider_phone || '—'}</dd></div>
              <div><dt>Price</dt><dd>{priceLabel(detail.price, detail.currency)}</dd></div><div><dt>Bookings</dt><dd>{Number(detail.booking_count || 0)}</dd></div>
              <div><dt>Created</dt><dd>{dateLabel(detail.created_at)}</dd></div><div><dt>Last Updated</dt><dd>{dateLabel(detail.updated_at)}</dd></div>
              {detail.rejection_reason && <div className="asm-detail-wide"><dt>Rejection Reason</dt><dd>{detail.rejection_reason}</dd></div>}
              {detail.approval_status === 'rejected' && <div><dt>Rejected Date</dt><dd>{dateLabel(detail.reviewed_at)}</dd></div>}
            </dl>
            <section className="asm-history"><h4>Administrative History</h4>{detail.history?.length ? <ul>{detail.history.map((entry, index) => <li key={`${entry.created_at}-${index}`}><strong>{String(entry.action).replaceAll('.', ' ')}</strong><span>{entry.actor_name || 'Administrator'} · {dateLabel(entry.created_at)}</span></li>)}</ul> : <p>No administrative history recorded.</p>}</section>
          </div>}
      <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" onClick={() => setServiceDialog(null)}>Close</button></footer>
    </Dialog>}

    {confirmation?.kind && ['approve', 'archive', 'reconsider'].includes(confirmation.kind) && <Dialog
      title={confirmation.kind === 'approve' ? 'Approve Service' : confirmation.kind === 'archive' ? 'Delete Service' : 'Reconsider Service'}
      onClose={() => !busy && setConfirmation(null)}
      className="asm-confirm-dialog"
    ><div className="asm-confirm-body">
      <p>{confirmation.kind === 'approve'
        ? `Approve “${confirmation.service.title}” and make it publicly available?`
        : confirmation.kind === 'archive'
          ? `Archive “${confirmation.service.title}”? It will be removed from active listings; bookings and payment history will be preserved.`
          : `Return “${confirmation.service.title}” to pending review?`}</p>
      {serviceError && <div className="asm-alert error" role="alert">{serviceError}</div>}
      <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button><button type="button" className={`asm-primary-button ${confirmation.kind === 'archive' ? 'danger' : ''}`} disabled={busy} onClick={() => void runServiceAction()}>{busy ? 'Working…' : confirmation.kind === 'approve' ? 'Approve Service' : confirmation.kind === 'archive' ? 'Delete Service' : 'Reconsider'}</button></footer>
    </div></Dialog>}

    {confirmation?.kind === 'reject' && <Dialog title="Reject Service" onClose={() => !busy && setConfirmation(null)} className="asm-confirm-dialog">
      <form className="asm-form" onSubmit={(event) => { event.preventDefault(); void runServiceAction(); }}>
        <p>Provide a clear reason for rejecting “{confirmation.service.title}”. The reason will be stored and included in the administrative audit history.</p>
        <label><span>Rejection Reason *</span><textarea required minLength="5" maxLength="1000" rows="4" value={rejectionReason} onChange={(event) => setRejectionReason(event.target.value)}/></label>
        {serviceError && <div className="asm-alert error" role="alert">{serviceError}</div>}
        <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button><button type="submit" className="asm-primary-button danger" disabled={busy}>{busy ? 'Rejecting…' : 'Reject Service'}</button></footer>
      </form>
    </Dialog>}

    {categoryDialog && <Dialog title={categoryDialog.kind === 'create' ? 'Add Category' : 'Edit Category'} onClose={() => !busy && setCategoryDialog(null)} className="asm-confirm-dialog">
      <form className="asm-form" onSubmit={saveCategory}>
        {categoryFormError && <div className="asm-alert error" role="alert">{categoryFormError}</div>}
        <label><span>Category Name *</span><input required minLength="3" maxLength="60" value={categoryForm.name} onChange={(event) => setCategoryForm((current) => ({ ...current, name: event.target.value }))}/></label>
        <label><span>Description</span><textarea rows="3" maxLength="500" value={categoryForm.description} onChange={(event) => setCategoryForm((current) => ({ ...current, description: event.target.value }))}/></label>
        <label><span>Display Order</span><input type="number" min="0" max="100000" value={categoryForm.display_order} onChange={(event) => setCategoryForm((current) => ({ ...current, display_order: event.target.value }))}/></label>
        <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" disabled={busy} onClick={() => setCategoryDialog(null)}>Cancel</button><button type="submit" className="asm-primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save Category'}</button></footer>
      </form>
    </Dialog>}

    {confirmation?.kind === 'delete-category' && <Dialog title="Delete Category" onClose={() => !busy && setConfirmation(null)} className="asm-confirm-dialog">
      <div className="asm-confirm-body"><p>Delete “{confirmation.category.name}”? This cannot be undone.</p>
        {categoryError && <div className="asm-alert error" role="alert">{categoryError}</div>}
        <footer className="asm-dialog-actions"><button type="button" className="asm-secondary-button" disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button><button type="button" className="asm-primary-button danger" disabled={busy} onClick={() => void deleteCategory()}>{busy ? 'Deleting…' : 'Delete Category'}</button></footer>
      </div>
    </Dialog>}
  </div>;
}
