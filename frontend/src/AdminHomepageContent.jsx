import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Eye, ImagePlus, Pencil, Plus, Search, Star, Trash2, Upload, X } from 'lucide-react';
import apiClient from './api/axios.js';
import HomepageImage from './HomepageImage.jsx';
import { validateHomepageImageFile } from './homepageContentUtils.js';
import './homepageContent.css';

const emptyForm = {
  title: '',
  shortDescription: '',
  fullDescription: '',
  category: '',
  eventDate: '',
  eventLocation: '',
  displayPosition: '0',
  status: 'draft',
  isFeatured: false,
  publishedAt: '',
};

function errorText(error) {
  return error?.response?.data?.error || error?.message || 'The content request failed.';
}

function localDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date);
}

export default function AdminHomepageContent({
  embedded = false,
  createRequest = 0,
  editTargetId = null,
  editRequest = 0,
  canCreate = true,
  canEdit = true,
  canDelete = true,
  canPublish = true,
  canFeature = true,
}) {
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [existingImage, setExistingImage] = useState('');
  const [imageFile, setImageFile] = useState(null);
  const [imageRemoved, setImageRemoved] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [detail, setDetail] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const previewRef = useRef('');
  const createKeyRef = useRef('');
  const lastCreateRequest = useRef(0);
  const lastEditRequest = useRef(0);
  const initialFormRef = useRef(null);

  const releasePreview = useCallback(() => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = '';
  }, []);

  useEffect(() => () => releasePreview(), [releasePreview]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const { data } = await apiClient.get('/admin/homepage-content', {
        params: { page, limit: 12, q: query || undefined, status: statusFilter || undefined },
      });
      setItems(Array.isArray(data?.data) ? data.data : []);
      setPagination(data?.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [page, query, statusFilter]);

  useEffect(() => { void loadItems(); }, [loadItems]);
  useEffect(() => {
    let active = true;
    apiClient.get('/admin/content-categories')
      .then(({ data }) => {
        if (active) setCategories(Array.isArray(data?.data) ? data.data : []);
      })
      .catch((error) => {
        if (active) setLoadError(errorText(error));
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!canCreate || createRequest <= 0 || lastCreateRequest.current === createRequest) return;
    lastCreateRequest.current = createRequest;
    closeEditor(true);
    createKeyRef.current = window.crypto.randomUUID();
    const nextForm = { ...emptyForm, category: categories.find((item) => item.isActive)?.name || '' };
    initialFormRef.current = JSON.stringify(nextForm);
    setForm(nextForm);
    setEditing({ id: null });
  }, [canCreate, categories, createRequest]);
  useEffect(() => {
    if (!canEdit || editRequest <= 0 || lastEditRequest.current === editRequest) return;
    if (!editTargetId) return;
    lastEditRequest.current = editRequest;
    void openEdit({ id: editTargetId });
  }, [canEdit, editRequest, editTargetId]);

  function closeEditor(force = false) {
    if (submitting && !force) return;
    if (!force && editing && (JSON.stringify(form) !== initialFormRef.current || imageFile || imageRemoved)
      && !window.confirm('Discard your unsaved content changes?')) return;
    releasePreview();
    setEditing(null);
    setPreviewOpen(false);
    setForm(emptyForm);
    setExistingImage('');
    setImageFile(null);
    setImageRemoved(false);
    setPreviewUrl('');
    setFormError('');
    setSubmitting(false);
    createKeyRef.current = '';
    initialFormRef.current = null;
  }

  function openCreate() {
    if (!canCreate) return;
    closeEditor(true);
    createKeyRef.current = window.crypto.randomUUID();
    const nextForm = { ...emptyForm, category: categories.find((item) => item.isActive)?.name || '' };
    initialFormRef.current = JSON.stringify(nextForm);
    setForm(nextForm);
    setEditing({ id: null });
  }

  async function openEdit(item) {
    if (!canEdit) return;
    setFormError('');
    setLoadError('');
    try {
      const { data } = await apiClient.get(`/admin/homepage-content/${encodeURIComponent(item.id)}`);
      const content = data.data;
      setEditing(content);
      const nextForm = {
        title: content.title || '',
        shortDescription: content.shortDescription || '',
        fullDescription: content.fullDescription || '',
        category: content.category || 'announcement',
        eventDate: content.eventDate || '',
        eventLocation: content.eventLocation || '',
        displayPosition: String(content.displayPosition ?? 0),
        status: content.status || 'draft',
        isFeatured: Boolean(content.isFeatured),
        publishedAt: localDateTime(content.publishedAt),
      };
      initialFormRef.current = JSON.stringify(nextForm);
      setForm(nextForm);
      setExistingImage(content.imageUrl || '');
      setImageFile(null);
      setImageRemoved(false);
      setPreviewUrl('');
      releasePreview();
    } catch (error) {
      setNotice({ type: 'error', text: errorText(error) });
    }
  }

  function chooseImage(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const validation = validateHomepageImageFile(file);
    if (!validation.valid) {
      setFormError(validation.error);
      return;
    }
    releasePreview();
    const normalizedFile = file.type === validation.mimeType
      ? file
      : new File([file], file.name, { type: validation.mimeType });
    const nextPreview = URL.createObjectURL(normalizedFile);
    previewRef.current = nextPreview;
    setImageFile(normalizedFile);
    setPreviewUrl(nextPreview);
    setImageRemoved(false);
    setFormError('');
  }

  function removeImage() {
    releasePreview();
    setPreviewUrl('');
    setImageFile(null);
    setImageRemoved(true);
    setExistingImage('');
  }

  async function saveContent(event, selectedStatus) {
    event.preventDefault();
    if (submitting) return;
    const nextStatus = selectedStatus || form.status;
    if (!canPublish && ((nextStatus === 'published') || (editing?.status && nextStatus !== editing.status))) return;
    if (editing?.id ? !canEdit : !canCreate) return;
    if (nextStatus === 'published' && !imageFile && (!existingImage || imageRemoved)) {
      setFormError('Upload an image before publishing content.');
      return;
    }
    setSubmitting(true);
    setFormError('');
    const payload = new FormData();
    Object.entries({
      ...form,
      status: nextStatus,
      publishedAt: form.publishedAt ? new Date(form.publishedAt).toISOString() : '',
      removeImage: imageRemoved ? 'true' : 'false',
      ...(editing?.id ? {} : { idempotencyKey: createKeyRef.current }),
    }).forEach(([key, value]) => payload.append(key, value));
    if (imageFile) payload.append('image', imageFile, imageFile.name);

    try {
      if (editing?.id) {
        await apiClient.put(`/admin/homepage-content/${encodeURIComponent(editing.id)}`, payload);
        setNotice({ type: 'success', text: 'Homepage content updated.' });
      } else {
        await apiClient.post('/admin/homepage-content', payload);
        setNotice({ type: 'success', text: nextStatus === 'published' ? 'Homepage content published.' : 'Draft saved.' });
      }
      closeEditor(true);
      await loadItems();
    } catch (error) {
      setFormError(errorText(error));
    } finally {
      setSubmitting(false);
    }
  }

  async function changeStatus(item, nextStatus) {
    if (!canPublish) return;
    try {
      await apiClient.patch(`/admin/homepage-content/${encodeURIComponent(item.id)}/status`, { status: nextStatus });
      setNotice({ type: 'success', text: nextStatus === 'published' ? 'Content published.' : nextStatus === 'archived' ? 'Content archived.' : 'Content unpublished.' });
      await loadItems();
    } catch (error) {
      setNotice({ type: 'error', text: errorText(error) });
    }
  }

  async function changeFeatured(item) {
    if (!canFeature) return;
    const isFeatured = !item.isFeatured;
    try {
      await apiClient.patch(`/admin/homepage-content/${encodeURIComponent(item.id)}/featured`, { isFeatured });
      setNotice({ type: 'success', text: isFeatured ? 'Content featured on the homepage.' : 'Content removed from homepage features.' });
      await loadItems();
    } catch (error) {
      setNotice({ type: 'error', text: errorText(error) });
    }
  }

  async function deleteContent() {
    if (!canDelete || !deleteTarget) return;
    try {
      await apiClient.delete(`/admin/homepage-content/${encodeURIComponent(deleteTarget.id)}`);
      setNotice({ type: 'success', text: 'Content deleted.' });
      setDeleteTarget(null);
      await loadItems();
    } catch (error) {
      setNotice({ type: 'error', text: errorText(error) });
    }
  }

  async function openView(item) {
    try {
      const { data } = await apiClient.get(`/admin/homepage-content/${encodeURIComponent(item.id)}`);
      setDetail(data.data);
    } catch (error) {
      setNotice({ type: 'error', text: errorText(error) });
    }
  }

  function submitSearch(event) {
    event.preventDefault();
    setPage(1);
    setQuery(search.trim());
  }

  const visibleImage = previewUrl || (!imageRemoved ? existingImage : '');

  return <section className="admin-homepage-content">
    {!embedded && <header className="admin-homepage-content-heading">
      <div><p className="eyebrow">CONTENT</p><h1>Homepage Content Management</h1><p>Create and publish announcements, event highlights, and updates shown on the homepage and customer dashboard.</p></div>
      {canCreate && <button className="button" type="button" onClick={openCreate}><Plus size={17}/>Add Content</button>}
    </header>}
    {notice && <div className={`homepage-content-notice ${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'}>{notice.text}<button type="button" aria-label="Dismiss notification" onClick={() => setNotice(null)}><X size={16}/></button></div>}
    <div className="admin-homepage-content-toolbar">
      <form onSubmit={submitSearch} role="search"><label className="sr-only" htmlFor="homepage-content-search">Search content</label><Search size={17}/><input id="homepage-content-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title or description"/><button className="button secondary small" type="submit">Search</button></form>
      <label className="homepage-content-status-filter">Status<select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select></label>
    </div>
    {loadError && <div className="alert error" role="alert">{loadError}<button className="button secondary small" type="button" onClick={() => void loadItems()}>Retry</button></div>}
    <div className="admin-homepage-content-table-wrap">
      <table className="admin-homepage-content-table">
        <thead><tr><th>Image</th><th>Title</th><th>Category</th><th>Status</th><th>Featured</th><th>Created</th><th>Published</th><th>Actions</th></tr></thead>
        <tbody>
          {loading && <tr><td colSpan="8"><span role="status">Loading homepage content…</span></td></tr>}
          {!loading && !loadError && !items.length && <tr><td colSpan="8"><div className="homepage-content-state"><strong>No content found</strong><p>Add a draft to start managing homepage updates.</p></div></td></tr>}
          {!loading && items.map((item) => <tr key={item.id}>
            <td>{item.imageUrl ? <HomepageImage className="admin-homepage-content-thumb" src={item.imageUrl} alt=""/> : <span className="admin-homepage-content-no-image"><ImagePlus size={18}/></span>}</td>
            <td><strong>{item.title}</strong><small>{item.shortDescription}</small></td>
            <td>{item.category.replaceAll('-', ' ')}</td>
            <td><span className={`homepage-content-status ${item.status}`}>{item.status}</span></td>
            <td><span className={`homepage-content-featured ${item.isFeatured ? 'active' : ''}`}>{item.isFeatured ? 'Featured' : 'Not featured'}</span></td>
            <td>{formatDate(item.createdAt)}</td>
            <td>{formatDate(item.publishedAt)}</td>
            <td><div className="admin-homepage-content-actions">
              <button type="button" title="View" aria-label={`View ${item.title}`} onClick={() => void openView(item)}><Eye size={16}/></button>
              {canEdit && <button type="button" title="Edit" aria-label={`Edit ${item.title}`} onClick={() => void openEdit(item)}><Pencil size={16}/></button>}
              {canFeature && <button type="button" title={item.isFeatured ? 'Remove from featured' : 'Feature on homepage'} aria-label={item.isFeatured ? `Remove ${item.title} from featured` : `Feature ${item.title} on homepage`} onClick={() => void changeFeatured(item)}><Star size={16} fill={item.isFeatured ? 'currentColor' : 'none'}/></button>}
              {canPublish && item.status !== 'published' && <button type="button" title="Publish" aria-label={`Publish ${item.title}`} onClick={() => void changeStatus(item, 'published')}><Upload size={16}/></button>}
              {canPublish && item.status === 'published' && <button type="button" title="Unpublish" aria-label={`Unpublish ${item.title}`} onClick={() => void changeStatus(item, 'draft')}><X size={16}/></button>}
              {canPublish && item.status !== 'archived' && <button type="button" title="Archive" aria-label={`Archive ${item.title}`} onClick={() => void changeStatus(item, 'archived')}><Archive size={16}/></button>}
              {canDelete && <button className="danger" type="button" title="Delete" aria-label={`Delete ${item.title}`} onClick={() => setDeleteTarget(item)}><Trash2 size={16}/></button>}
            </div></td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {pagination.totalPages > 1 && <nav className="homepage-content-pagination" aria-label="Admin content pages"><button className="button secondary small" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pagination.totalPages} · {pagination.total} items</span><button className="button secondary small" type="button" disabled={page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button></nav>}

    {editing && <div className="homepage-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeEditor()}>
      <form className="homepage-content-dialog homepage-content-editor" onSubmit={(event) => void saveContent(event)}>
        <header><div><p className="eyebrow">{editing.id ? 'EDIT CONTENT' : 'NEW CONTENT'}</p><h2>{editing.id ? 'Update homepage content' : 'Add homepage content'}</h2></div><button className="homepage-content-close" type="button" aria-label="Close editor" onClick={closeEditor}><X size={20}/></button></header>
        <div className="homepage-content-editor-body">
          {formError && <p className="alert error" role="alert">{formError}</p>}
          <div className="homepage-content-form-grid">
            <label className="field"><span>Content Title</span><input required minLength="2" maxLength="160" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}/></label>
            <label className="field"><span>Content Category</span><select required value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}><option value="" disabled>Select a category</option>{categories.filter((item) => item.isActive || item.name === form.category).map((item) => <option value={item.name} key={item.id}>{item.name}</option>)}</select></label>
            <label className="field homepage-content-form-wide"><span>Short Description</span><textarea required minLength="2" maxLength="320" rows="2" value={form.shortDescription} onChange={(event) => setForm((current) => ({ ...current, shortDescription: event.target.value }))}/></label>
            <label className="field homepage-content-form-wide"><span>Full Description</span><textarea required minLength="2" maxLength="10000" rows="5" value={form.fullDescription} onChange={(event) => setForm((current) => ({ ...current, fullDescription: event.target.value }))}/></label>
            <div className="homepage-content-form-wide"><span className="homepage-content-field-label">Image Upload</span>
              <div className="homepage-content-upload">
                {visibleImage ? <HomepageImage className="homepage-content-preview" src={visibleImage} alt="Image preview"/> : <div className="homepage-content-preview-empty"><ImagePlus size={24}/><span>Choose a photo to preview</span></div>}
                <div><label className="button secondary small homepage-content-file-button"><Upload size={15}/>{imageFile ? 'Replace Photo' : 'Choose Photo'}<input type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" onChange={chooseImage}/></label>
                  {(imageFile || existingImage) && <button className="button secondary small" type="button" onClick={removeImage}>Remove Photo</button>}
                  <small>JPG, JPEG, PNG, or WebP · maximum 5 MB</small>
                </div>
              </div>
            </div>
            <label className="field"><span>Optional Event Date</span><input type="date" value={form.eventDate} onChange={(event) => setForm((current) => ({ ...current, eventDate: event.target.value }))}/></label>
            <label className="field"><span>Optional Event Location</span><input maxLength="160" value={form.eventLocation} onChange={(event) => setForm((current) => ({ ...current, eventLocation: event.target.value }))}/></label>
            <label className="field"><span>Display Position</span><input type="number" min="0" max="100000" value={form.displayPosition} onChange={(event) => setForm((current) => ({ ...current, displayPosition: event.target.value }))}/></label>
            {canPublish && <label className="field"><span>Publication Status</span><select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select></label>}
            {canFeature && <label className="homepage-content-feature-toggle"><input type="checkbox" checked={form.isFeatured} onChange={(event) => setForm((current) => ({ ...current, isFeatured: event.target.checked }))}/><span>Feature on homepage and customer dashboard</span></label>}
            <label className="field homepage-content-form-wide"><span>Publish Date</span><input type="datetime-local" value={form.publishedAt} onChange={(event) => setForm((current) => ({ ...current, publishedAt: event.target.value }))}/><small>Leave blank to publish immediately.</small></label>
          </div>
        </div>
        <footer className="homepage-content-editor-footer">
          <button className="button secondary" type="button" disabled={submitting} onClick={() => setPreviewOpen(true)}>Preview</button>
          <button className="button secondary" type="button" disabled={submitting} onClick={closeEditor}>Cancel</button>
          {(editing.id ? canEdit : canCreate) && (canPublish || form.status === 'draft') && <button className="button secondary" type="button" disabled={submitting} onClick={(event) => void saveContent(event, 'draft')}>{submitting ? 'Saving…' : 'Save Draft'}</button>}
          {editing.id && canEdit && <button className="button secondary" type="button" disabled={submitting} onClick={(event) => void saveContent(event)}>{submitting ? 'Saving…' : 'Update'}</button>}
          {canPublish && <button className="button" type="button" disabled={submitting} onClick={(event) => void saveContent(event, 'published')}>{submitting ? 'Saving…' : 'Publish'}</button>}
        </footer>
      </form>
    </div>}

    {previewOpen && <div className="homepage-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && setPreviewOpen(false)}>
      <section className="homepage-content-dialog" role="dialog" aria-modal="true" aria-labelledby="homepage-content-preview-title">
        <button className="homepage-content-close" type="button" aria-label="Close preview" onClick={() => setPreviewOpen(false)}><X size={20}/></button>
        {visibleImage && <HomepageImage className="homepage-content-detail-image" src={visibleImage} alt={form.title || 'Content preview'}/>}
        <div className="homepage-content-detail-body"><span className={`homepage-content-status ${form.status}`}>Preview · {form.status}</span><h2 id="homepage-content-preview-title">{form.title || 'Untitled homepage content'}</h2><p>{form.shortDescription || 'Add a short description.'}</p><p>{form.fullDescription || 'Add the full content to preview it here.'}</p><small>{form.category || 'No category selected'} · {formatDate(form.publishedAt)}</small></div>
        <footer><button className="button" type="button" onClick={() => setPreviewOpen(false)}>Back to editing</button></footer>
      </section>
    </div>}

    {detail && <div className="homepage-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && setDetail(null)}><section className="homepage-content-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-content-detail-title"><button className="homepage-content-close" type="button" aria-label="Close details" onClick={() => setDetail(null)}><X size={20}/></button>{detail.imageUrl && <HomepageImage className="homepage-content-detail-image" src={detail.imageUrl} alt={detail.title}/>}<div className="homepage-content-detail-body"><span className={`homepage-content-status ${detail.status}`}>{detail.status}</span><h2 id="admin-content-detail-title">{detail.title}</h2><p>{detail.fullDescription}</p><small>{detail.category.replaceAll('-', ' ')} · {formatDate(detail.publishedAt)}</small></div></section></div>}
    {canDelete && deleteTarget && <div className="homepage-content-overlay"><section className="homepage-content-confirm" role="alertdialog" aria-modal="true" aria-labelledby="homepage-content-delete-title"><h2 id="homepage-content-delete-title">Delete this content?</h2><p><strong>{deleteTarget.title}</strong> and its uploaded image will be permanently removed.</p><div><button className="button secondary" type="button" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="button danger" type="button" onClick={() => void deleteContent()}>Delete</button></div></section></div>}
  </section>;
}
