import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive, BookOpen, FileImage, Eye, Upload,
  FileText, Image, Layers3, LoaderCircle, Pencil, Plus, RefreshCw, Search, Star,
  Trash2, Users, X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import AdminPosts from './AdminPosts.jsx';
import AdminHomepageContent from './AdminHomepageContent.jsx';
import AdminHeroImages from './AdminHeroImages.jsx';
import HomepageImage from './HomepageImage.jsx';
import './adminContentManagement.css';

const TABS = [
  { id: 'all', label: 'All Content', icon: Layers3 },
  { id: 'posts', label: 'Posts & Announcements', icon: FileText },
  { id: 'homepage', label: 'Homepage Content', icon: BookOpen },
  { id: 'banners', label: 'Hero Images / Banners', icon: Image },
  { id: 'categories', label: 'Categories', icon: FileImage },
];
const PAGE_SIZE_OPTIONS = [5, 10, 25, 50];
const contentTypeNames = { post: 'Post', homepage: 'Homepage', banner: 'Banner' };

function messageFrom(error) {
  return error?.response?.data?.error || error?.message || 'The content request failed.';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

function normalizeContent(row) {
  return {
    ...row,
    contentType: row.content_type || row.contentType,
    contentKey: row.contentKey || row.content_key,
    authorName: row.author_name || row.authorName || 'EventHub',
    imageUrl: row.imageUrl || row.image_url || '',
    createdAt: row.created_at || row.createdAt,
    publishedAt: row.published_at || row.publishedAt,
    isFeatured: Boolean(row.isFeatured ?? row.is_featured),
  };
}

function StatCard({ title, value, icon: Icon, tone }) {
  return <article className={`admin-content-stat ${tone}`}>
    <span className="admin-content-stat-icon"><Icon size={18}/></span>
    <div><p>{title}</p><strong>{new Intl.NumberFormat().format(value || 0)}</strong></div>
  </article>;
}

function ContentDetails({ item, onClose, onEdit, canEdit }) {
  if (!item) return null;
  return <div className="admin-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="admin-content-dialog admin-content-detail" role="dialog" aria-modal="true" aria-labelledby="admin-content-detail-title">
      <header><div><span className={`admin-content-status ${item.status}`}>{String(item.status || 'draft').replaceAll('_', ' ')}</span><button type="button" className="admin-content-close" onClick={onClose} aria-label="Close details"><X size={19}/></button></div></header>
      {item.imageUrl && <HomepageImage className="admin-content-detail-image" src={item.imageUrl} alt={item.title || 'Content image'}/>}
      <div className="admin-content-detail-body">
        <p className="admin-content-eyebrow">{contentTypeNames[item.contentType] || 'Content'}{item.category ? ` · ${item.category}` : ''}</p>
        <h2 id="admin-content-detail-title">{item.title}</h2>
        {item.description && <p className="admin-content-detail-description">{item.description}</p>}
        <dl>
          <div><dt>Author</dt><dd>{item.authorName || 'EventHub'}</dd></div>
          <div><dt>Created</dt><dd>{formatDate(item.createdAt)}</dd></div>
          <div><dt>Published</dt><dd>{formatDate(item.publishedAt)}</dd></div>
          <div><dt>Featured</dt><dd>{item.isFeatured ? 'Yes' : 'No'}</dd></div>
        </dl>
      </div>
      <footer><button className="button secondary" type="button" onClick={onClose}>Close</button>{canEdit && <button className="button" type="button" onClick={() => onEdit(item)}><Pencil size={15}/>Edit</button>}</footer>
    </section>
  </div>;
}

function CategoriesTab({ canCreate, canEdit, canDelete }) {
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: '', description: '' });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await apiClient.get('/admin/content-categories');
      if (!Array.isArray(data?.data)) throw new Error('The categories service returned an invalid response.');
      setCategories(data.data);
    } catch (issue) {
      setError(messageFrom(issue));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  function openEditor(category = null) {
    setEditing(category);
    setForm({ name: category?.name || '', description: category?.description || '' });
    setNotice('');
  }

  async function saveCategory(event) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice('');
    try {
      const url = editing ? `/admin/content-categories/${editing.id}` : '/admin/content-categories';
      if (editing) await apiClient.patch(url, form);
      else await apiClient.post(url, form);
      setEditing(null);
      setNotice(editing ? 'Category updated.' : 'Category added.');
      await load();
    } catch (issue) {
      setNotice(messageFrom(issue));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(category) {
    try {
      await apiClient.patch(`/admin/content-categories/${category.id}/status`, { isActive: !category.isActive });
      setNotice(category.isActive ? 'Category deactivated.' : 'Category activated.');
      await load();
    } catch (issue) {
      setNotice(messageFrom(issue));
    }
  }

  async function deleteCategory() {
    if (!deleteTarget) return;
    try {
      await apiClient.delete(`/admin/content-categories/${deleteTarget.id}`);
      setDeleteTarget(null);
      setNotice('Category deleted.');
      await load();
    } catch (issue) {
      setNotice(messageFrom(issue));
    }
  }

  return <section className="admin-content-panel">
    <header className="admin-content-panel-heading"><div><h2>Content categories</h2><p>Categories are shared across posts and homepage updates.</p></div>
      {canCreate && <button className="button" type="button" onClick={() => openEditor()}><Plus size={16}/>Add category</button>}
    </header>
    {notice && <p className="admin-content-notice" role="status">{notice}</p>}
    {error && <div className="admin-content-error" role="alert">{error}<button className="button secondary small" type="button" onClick={() => void load()}>Retry</button></div>}
    <div className="admin-content-table-scroll"><table className="admin-content-table admin-content-category-table">
      <thead><tr><th>Category name</th><th>Description</th><th>Content</th><th>Status</th><th>Actions</th></tr></thead>
      <tbody>
        {loading && <tr><td colSpan="5"><span className="admin-content-loading"><LoaderCircle size={18}/>Loading categories…</span></td></tr>}
        {!loading && !error && !categories.length && <tr><td colSpan="5"><div className="admin-content-empty"><strong>No categories yet</strong><span>Add a category to organize posts and homepage content.</span></div></td></tr>}
        {!loading && categories.map((category) => <tr key={category.id}>
          <td><strong>{category.name}</strong></td><td>{category.description || '—'}</td><td>{category.contentCount || 0}</td>
          <td><span className={`admin-content-status ${category.isActive ? 'published' : 'draft'}`}>{category.isActive ? 'Active' : 'Inactive'}</span></td>
          <td><div className="admin-content-row-actions">
            {canEdit && <button type="button" title={`Edit ${category.name}`} aria-label={`Edit ${category.name}`} onClick={() => openEditor(category)}><Pencil size={15}/></button>}
            {canEdit && <button type="button" title={category.isActive ? 'Deactivate category' : 'Activate category'} aria-label={`${category.isActive ? 'Deactivate' : 'Activate'} ${category.name}`} onClick={() => void toggleActive(category)}><Archive size={15}/></button>}
            {canDelete && <button className="danger" type="button" title={`Delete ${category.name}`} aria-label={`Delete ${category.name}`} onClick={() => setDeleteTarget(category)}><Trash2 size={15}/></button>}
          </div></td>
        </tr>)}
      </tbody>
    </table></div>
    {editing && <div className="admin-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && setEditing(null)}>
      <form className="admin-content-dialog admin-content-category-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-content-category-title" onSubmit={(event) => void saveCategory(event)}>
        <header><h2 id="admin-content-category-title">{editing.id ? 'Edit category' : 'Add category'}</h2><button className="admin-content-close" type="button" onClick={() => setEditing(null)} aria-label="Close category editor"><X size={18}/></button></header>
        {notice && <p className="admin-content-error" role="alert">{notice}</p>}
        <label className="field"><span>Category name</span><input required minLength="2" maxLength="120" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}/></label>
        <label className="field"><span>Description (optional)</span><textarea rows="3" maxLength="500" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>
        <footer><button className="button secondary" type="button" disabled={saving} onClick={() => setEditing(null)}>Cancel</button><button className="button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save category'}</button></footer>
      </form>
    </div>}
    {deleteTarget && <div className="admin-content-overlay"><section className="admin-content-dialog admin-content-category-dialog" role="alertdialog" aria-modal="true" aria-labelledby="admin-category-delete-title">
      <h2 id="admin-category-delete-title">Delete category?</h2><p><strong>{deleteTarget.name}</strong> will be permanently removed. Categories used by content cannot be deleted.</p>
      <footer><button className="button secondary" type="button" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="button danger" type="button" onClick={() => void deleteCategory()}>Delete category</button></footer>
    </section></div>}
  </section>;
}

export default function AdminContentManagement({
  initialTab = 'all',
  permissions = { create: true, edit: true, delete: true, publish: true, feature: true },
}) {
  const [tab, setTab] = useState(initialTab);
  const [stats, setStats] = useState({ total: 0, published: 0, drafts: 0, pendingReview: 0, featured: 0 });
  const [rows, setRows] = useState([]);
  const [categories, setCategories] = useState([]);
  const [filters, setFilters] = useState({ q: '', type: '', category: '', author: '', status: '', sortBy: 'created_at', sortDirection: 'desc' });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createRequest, setCreateRequest] = useState({ post: 0, homepage: 0 });
  const [editRequest, setEditRequest] = useState({ id: null, type: '', request: 0 });
  const [detail, setDetail] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [actionNotice, setActionNotice] = useState('');
  const [selectedKeys, setSelectedKeys] = useState([]);
  const isFiltering = Object.values(filters).some((value) => value && value !== 'created_at' && value !== 'desc');

  const loadOverview = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortBy: filters.sortBy,
        sortDirection: filters.sortDirection,
      });
      for (const key of ['q', 'type', 'category', 'author', 'status']) {
        if (filters[key]) params.set(key, filters[key]);
      }
      const [overviewResponse, listResponse, categoryResponse] = await Promise.all([
        apiClient.get('/admin/content-management/overview', { signal }),
        apiClient.get(`/admin/content-management?${params}`, { signal }),
        apiClient.get('/admin/content-categories', { signal }),
      ]);
      if (!listResponse.data || !Array.isArray(listResponse.data.data) || !listResponse.data.pagination) {
        throw new Error('The content service returned an invalid list response.');
      }
      setStats(overviewResponse.data?.data || { total: 0, published: 0, drafts: 0, pendingReview: 0, featured: 0 });
      setRows(listResponse.data.data.map(normalizeContent));
      setTotal(Number(listResponse.data.pagination.total || 0));
      setTotalPages(Math.max(1, Number(listResponse.data.pagination.totalPages || 1)));
      setCategories(Array.isArray(categoryResponse.data?.data) ? categoryResponse.data.data : []);
    } catch (issue) {
      if (issue.name !== 'CanceledError' && issue.name !== 'AbortError' && !signal?.aborted) setError(messageFrom(issue));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [filters, page, pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    void loadOverview(controller.signal);
    return () => controller.abort();
  }, [loadOverview, refreshKey]);

  const visibleRows = useMemo(() => rows, [rows]);

  function applySearch(event) {
    event.preventDefault();
    setPage(1);
    setSelectedKeys([]);
    setFilters((current) => ({ ...current, q: search.trim() }));
  }

  function clearFilters() {
    setSearch('');
    setPage(1);
    setSelectedKeys([]);
    setFilters({ q: '', type: '', category: '', author: '', status: '', sortBy: 'created_at', sortDirection: 'desc' });
  }

  function changeFilter(key, value) {
    setPage(1);
    setSelectedKeys([]);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function refresh() {
    setSelectedKeys([]);
    setRefreshKey((current) => current + 1);
  }

  function toggleAllVisible(checked) {
    const visibleKeys = visibleRows.map((item) => item.contentKey || `${item.contentType}:${item.id}`);
    setSelectedKeys((current) => checked
      ? [...new Set([...current, ...visibleKeys])]
      : current.filter((key) => !visibleKeys.includes(key)));
  }

  function createContent(type) {
    if (!permissions.create) return;
    setCreateMenuOpen(false);
    if (type === 'post' || type === 'homepage') {
      setTab(type === 'post' ? 'posts' : 'homepage');
      setCreateRequest((current) => ({ ...current, [type]: current[type] + 1 }));
    } else {
      setTab('banners');
    }
  }

  function editContent(item) {
    if (!permissions.edit) return;
    setDetail(null);
    const tabId = item.contentType === 'post' ? 'posts' : item.contentType === 'homepage' ? 'homepage' : 'banners';
    setTab(tabId);
    setEditRequest((current) => ({ id: item.id, type: item.contentType, request: current.request + 1 }));
  }

  async function viewContent(item) {
    setError('');
    try {
      let data;
      if (item.contentType === 'post') {
        ({ data } = await apiClient.get(`/admin/posts/${encodeURIComponent(item.id)}`));
      } else if (item.contentType === 'homepage') {
        ({ data } = await apiClient.get(`/admin/homepage-content/${encodeURIComponent(item.id)}`));
      } else {
        const response = await apiClient.get('/admin/hero-slides');
        data = { data: response.data?.data?.find((slide) => String(slide.id) === String(item.id)) };
      }
      if (!data?.data) throw new Error('This content item could not be found.');
      const details = data.data;
      setDetail(normalizeContent({
        ...item,
        ...details,
        description: details.fullDescription || details.description || details.summary || item.description,
        imageUrl: details.imageUrl || item.imageUrl,
        authorName: details.authorName || item.authorName,
        category: details.category || item.category,
        createdAt: details.createdAt || item.createdAt,
        publishedAt: details.publishedAt || item.publishedAt,
        isFeatured: details.isFeatured ?? item.isFeatured,
        status: details.status || (details.isActive ? 'published' : item.status),
      }));
    } catch (issue) {
      setError(messageFrom(issue));
    }
  }

  async function deleteContent() {
    if (!deleteTarget) return;
    try {
      const collection = deleteTarget.contentType === 'post' ? 'posts'
        : deleteTarget.contentType === 'homepage' ? 'homepage-content' : 'hero-slides';
      await apiClient.delete(`/admin/${collection}/${encodeURIComponent(deleteTarget.id)}`);
      setActionNotice(`${contentTypeNames[deleteTarget.contentType]} deleted.`);
      setDeleteTarget(null);
      refresh();
    } catch (issue) {
      setActionNotice(messageFrom(issue));
    }
  }

  async function updateContent(item, action) {
    try {
      if (item.contentType === 'post') {
        const routeAction = action === 'status' ? 'publish' : action === 'featured' ? 'feature' : action;
        await apiClient.patch(`/admin/posts/${encodeURIComponent(item.id)}/${routeAction}`);
      } else if (item.contentType === 'homepage') {
        const path = `/admin/homepage-content/${encodeURIComponent(item.id)}`;
        if (action === 'featured') {
          await apiClient.patch(`${path}/featured`, { isFeatured: !item.isFeatured });
        } else {
          const nextStatus = action === 'status'
            ? (item.status === 'published' ? 'draft' : 'published')
            : item.status === 'archived' ? 'draft' : 'archived';
          await apiClient.patch(`${path}/status`, { status: nextStatus });
        }
      } else if (action === 'status') {
        const { data } = await apiClient.get('/admin/hero-slides');
        const slide = data?.data?.find((current) => String(current.id) === String(item.id));
        if (!slide) throw new Error('This banner could not be found.');
        const payload = new FormData();
        payload.append('altText', slide.altText);
        payload.append('linkUrl', slide.linkUrl || '');
        payload.append('isActive', String(!slide.isActive));
        await apiClient.put(`/admin/hero-slides/${encodeURIComponent(item.id)}`, payload);
      } else {
        return;
      }
      setActionNotice(action === 'featured'
        ? (item.isFeatured ? 'Content removed from featured.' : 'Content featured.')
        : action === 'archive' ? 'Content archived.' : 'Content status updated.');
      refresh();
    } catch (issue) {
      setActionNotice(messageFrom(issue));
    }
  }

  function rowEditRequest(item) {
    return editRequest.type === item.contentType && String(editRequest.id) === String(item.id)
      ? editRequest.request
      : 0;
  }

  return <section className="admin-content-management">
    <header className="admin-content-heading">
      <div className="admin-content-heading-icon"><FileText size={23}/></div>
      <div className="admin-content-heading-copy"><p className="admin-content-eyebrow">EVENTHUB · ADMINISTRATION</p><h1>Content Management</h1><p>Manage website content, announcements, homepage updates, and promotional banners.</p></div>
      <div className="admin-content-heading-actions">
        <div className="admin-content-create-wrap">
          <button className="button admin-content-create-button" type="button" disabled={!permissions.create} onClick={() => setCreateMenuOpen((current) => !current)}><Plus size={17}/>Create Content</button>
          {createMenuOpen && <div className="admin-content-create-menu" role="menu">
            <button type="button" role="menuitem" onClick={() => createContent('post')}>Post or announcement</button>
            <button type="button" role="menuitem" onClick={() => createContent('homepage')}>Homepage update</button>
            <button type="button" role="menuitem" onClick={() => createContent('banner')}>Hero image or banner</button>
          </div>}
        </div>
        <button className="button secondary admin-content-refresh" type="button" onClick={refresh}><RefreshCw size={16}/>Refresh</button>
      </div>
    </header>

    {actionNotice && <div className="admin-content-notice" role="status">{actionNotice}<button type="button" aria-label="Dismiss notification" onClick={() => setActionNotice('')}><X size={15}/></button></div>}
    {error && <div className="admin-content-error" role="alert">{error}<button className="button secondary small" type="button" onClick={refresh}>Retry</button></div>}

    <div className="admin-content-stats">
      <StatCard title="Total Content" value={stats.total} icon={FileText} tone="blue"/>
      <StatCard title="Published" value={stats.published} icon={BookOpen} tone="green"/>
      <StatCard title="Drafts" value={stats.drafts} icon={Pencil} tone="amber"/>
      <StatCard title="Pending Review" value={stats.pendingReview} icon={Users} tone="violet"/>
      <StatCard title="Featured Content" value={stats.featured} icon={Star} tone="rose"/>
    </div>

    <nav className="admin-content-tabs" aria-label="Content management sections">
      {TABS.map(({ id, label, icon: Icon }) => <button key={id} type="button" className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><Icon size={16}/>{label}</button>)}
    </nav>

    {tab === 'all' && <>
      <div className="admin-content-filters">
        <form className="admin-content-search" role="search" onSubmit={applySearch}><Search size={16}/><input aria-label="Search content" placeholder="Search title or description" value={search} onChange={(event) => setSearch(event.target.value)}/><button className="button secondary small" type="submit">Search</button></form>
        <label><span>Type</span><select value={filters.type} onChange={(event) => changeFilter('type', event.target.value)}><option value="">All types</option><option value="post">Posts</option><option value="homepage">Homepage</option><option value="banner">Banners</option></select></label>
        <label><span>Category</span><select value={filters.category} onChange={(event) => changeFilter('category', event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select></label>
        <label><span>Author</span><input value={filters.author} onChange={(event) => changeFilter('author', event.target.value)} placeholder="Any author"/></label>
        <label><span>Status</span><select value={filters.status} onChange={(event) => changeFilter('status', event.target.value)}><option value="">All statuses</option><option value="published">Published</option><option value="draft">Draft</option><option value="pending_review">Pending review</option><option value="archived">Archived</option></select></label>
        <label><span>Sort by</span><select value={`${filters.sortBy}:${filters.sortDirection}`} onChange={(event) => { const [sortBy, sortDirection] = event.target.value.split(':'); setFilters((current) => ({ ...current, sortBy, sortDirection })); setPage(1); }}><option value="created_at:desc">Newest first</option><option value="created_at:asc">Oldest first</option><option value="title:asc">Title A–Z</option><option value="title:desc">Title Z–A</option></select></label>
        {isFiltering && <button className="admin-content-clear" type="button" onClick={clearFilters}>Clear filters</button>}
      </div>
      <div className="admin-content-table-scroll">
        <table className="admin-content-table">
          <thead><tr><th><input type="checkbox" aria-label="Select all content on this page" checked={visibleRows.length > 0 && visibleRows.every((item) => selectedKeys.includes(item.contentKey || `${item.contentType}:${item.id}`))} onChange={(event) => toggleAllVisible(event.target.checked)}/></th><th>Image</th><th>Content title</th><th>Type</th><th>Category</th><th>Author</th><th>Created</th><th>Published</th><th>Status</th><th>Featured</th><th>Actions</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="11"><span className="admin-content-loading"><LoaderCircle size={18}/>Loading content…</span></td></tr>}
            {!loading && !error && !visibleRows.length && <tr><td colSpan="11"><div className="admin-content-empty"><strong>No content found</strong><span>{isFiltering ? 'Try adjusting your search or filters.' : 'Create a post or update to get started.'}</span></div></td></tr>}
            {!loading && visibleRows.map((item) => <tr key={item.contentKey || `${item.contentType}:${item.id}`}>
              <td><input type="checkbox" aria-label={`Select ${item.title}`} checked={selectedKeys.includes(item.contentKey || `${item.contentType}:${item.id}`)} onChange={(event) => { const key = item.contentKey || `${item.contentType}:${item.id}`; setSelectedKeys((current) => event.target.checked ? [...new Set([...current, key])] : current.filter((selected) => selected !== key)); }}/></td>
              <td>{item.imageUrl ? <HomepageImage className="admin-content-thumb" src={item.imageUrl} alt=""/> : <span className="admin-content-thumb-placeholder"><Image size={16}/></span>}</td>
              <td className="admin-content-title-cell"><strong>{item.title}</strong><small>{item.description || '—'}</small></td>
              <td>{contentTypeNames[item.contentType] || item.contentType}</td><td>{item.category || '—'}</td><td>{item.authorName}</td>
              <td>{formatDate(item.createdAt)}</td><td>{formatDate(item.publishedAt)}</td>
              <td><span className={`admin-content-status ${item.status}`}>{String(item.status || 'draft').replaceAll('_', ' ')}</span></td>
              <td><span className={`admin-content-featured ${item.isFeatured ? 'on' : ''}`}>{item.isFeatured ? 'Featured' : '—'}</span></td>
              <td><div className="admin-content-row-actions">
                <button type="button" title="View" aria-label={`View ${item.title}`} onClick={() => void viewContent(item)}><Eye size={15}/></button>
                {permissions.edit && <button type="button" title="Edit" aria-label={`Edit ${item.title}`} onClick={() => editContent(item)}><Pencil size={15}/></button>}
                {permissions.publish && item.status !== 'archived' && <button type="button" title={item.status === 'published' ? 'Unpublish' : 'Publish'} aria-label={`${item.status === 'published' ? 'Unpublish' : 'Publish'} ${item.title}`} onClick={() => void updateContent(item, 'status')}><Upload size={15}/></button>}
                {permissions.feature && item.contentType !== 'banner' && item.status === 'published' && <button type="button" title={item.isFeatured ? 'Unfeature' : 'Feature'} aria-label={`${item.isFeatured ? 'Unfeature' : 'Feature'} ${item.title}`} onClick={() => void updateContent(item, 'featured')}><Star size={15} fill={item.isFeatured ? 'currentColor' : 'none'}/></button>}
                {permissions.edit && item.contentType !== 'banner' && <button type="button" title={item.status === 'archived' ? 'Restore' : 'Archive'} aria-label={`${item.status === 'archived' ? 'Restore' : 'Archive'} ${item.title}`} onClick={() => void updateContent(item, 'archive')}><Archive size={15}/></button>}
                {permissions.delete && <button className="danger" type="button" title="Delete" aria-label={`Delete ${item.title}`} onClick={() => setDeleteTarget(item)}><Trash2 size={15}/></button>}
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <footer className="admin-content-pagination"><span>{selectedKeys.length ? `${selectedKeys.length} selected · ` : ''}{total ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}` : '0 items'}</span><label>Rows per page<select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); setSelectedKeys([]); }}>{PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}</select></label><div><button className="button secondary small" type="button" disabled={page <= 1 || loading} onClick={() => { setSelectedKeys([]); setPage((current) => current - 1); }}>Previous</button><span>Page {page} of {totalPages}</span><button className="button secondary small" type="button" disabled={page >= totalPages || loading} onClick={() => { setSelectedKeys([]); setPage((current) => current + 1); }}>Next</button></div></footer>
    </>}

    {tab === 'posts' && <AdminPosts key={`posts-${refreshKey}`} embedded canCreate={permissions.create} canEdit={permissions.edit} canDelete={permissions.delete} canFeature={permissions.feature} canPublish={permissions.publish} createRequest={createRequest.post} editTargetId={editRequest.id} editRequest={rowEditRequest({ id: editRequest.id, contentType: 'post' })}/>}
    {tab === 'homepage' && <AdminHomepageContent key={`homepage-${refreshKey}`} embedded canCreate={permissions.create} canEdit={permissions.edit} canDelete={permissions.delete} canPublish={permissions.publish} canFeature={permissions.feature} createRequest={createRequest.homepage} editTargetId={editRequest.id} editRequest={rowEditRequest({ id: editRequest.id, contentType: 'homepage' })}/>}
    {tab === 'banners' && <AdminHeroImages key={`banners-${refreshKey}`} embedded canCreate={permissions.create} canEdit={permissions.edit} canDelete={permissions.delete} editTargetId={editRequest.id} editRequest={rowEditRequest({ id: editRequest.id, contentType: 'banner' })}/>}
    {tab === 'categories' && <CategoriesTab canCreate={permissions.create} canEdit={permissions.edit} canDelete={permissions.delete}/>}

    <ContentDetails item={detail} onClose={() => setDetail(null)} onEdit={editContent} canEdit={permissions.edit}/>
    {deleteTarget && <div className="admin-content-overlay"><section className="admin-content-dialog admin-content-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="admin-content-delete-title">
      <h2 id="admin-content-delete-title">Delete content?</h2><p><strong>{deleteTarget.title}</strong> will be permanently deleted. This cannot be undone.</p>
      <footer><button className="button secondary" type="button" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="button danger" type="button" onClick={() => void deleteContent()}>Delete content</button></footer>
    </section></div>}
  </section>;
}
