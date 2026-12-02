import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArchiveRestore, BookOpen, Eye, Pencil, Plus, Search, Star, Trash2, Upload, X } from 'lucide-react';
import apiClient from './api/axios.js';
import HomepageImage from './HomepageImage.jsx';
import { POST_CATEGORIES } from './PostsFeed.jsx';
import './homepageContent.css';
import './posts.css';

const blankForm = { title: '', description: '', summary: '', category: POST_CATEGORIES[0], status: 'draft', is_featured: false };
const errorMessage = (error) => error?.response?.data?.error || error?.message || 'The post could not be saved.';
const dateLabel = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : '—';

export default function AdminPosts({ apiBasePath = '/admin/posts', canFeature = true, canPublish = true }) {
  const [posts, setPosts] = useState([]);
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 1 });
  const [capabilities, setCapabilities] = useState(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [editor, setEditor] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [wasArchived, setWasArchived] = useState(false);
  const [form, setForm] = useState(blankForm);
  const [imageFile, setImageFile] = useState(null);
  const [existingImage, setExistingImage] = useState('');
  const [preview, setPreview] = useState('');
  const [dragging, setDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const previewRef = useRef('');

  const loadPosts = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiClient.get(apiBasePath, { params: { page, limit: 12, search: query || undefined, category: category || undefined, status: status || undefined } });
      setPosts(response.data?.data || []);
      setPagination(response.data?.pagination || { total: 0, totalPages: 1 });
      setCapabilities(response.data?.capabilities || null);
    } catch (error) {
      setNotice({ error: true, text: errorMessage(error) });
    } finally {
      setLoading(false);
    }
  }, [apiBasePath, category, page, query, status]);
  useEffect(() => { void loadPosts(); }, [loadPosts]);
  useEffect(() => () => { if (previewRef.current) URL.revokeObjectURL(previewRef.current); }, []);

  function setImage(file) {
    if (!file) return;
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file.type) || file.size > 5 * 1024 * 1024) {
      setFormError('Choose a JPG, PNG, or WebP image up to 5 MB.');
      return;
    }
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = URL.createObjectURL(file);
    setImageFile(file);
    setPreview(previewRef.current);
    setFormError('');
  }

  function closeEditor(force = false) {
    if (saving && !force) return;
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = '';
    setEditor(false);
    setEditingId(null);
    setWasArchived(false);
    setForm(blankForm);
    setImageFile(null);
    setExistingImage('');
    setPreview('');
    setFormError('');
  }

  function openCreate() {
    closeEditor(true);
    setEditor(true);
  }

  async function openEdit(post) {
    setNotice(null);
    try {
      const response = await apiClient.get(`${apiBasePath}/${encodeURIComponent(post.id)}`);
      const data = response.data.data;
      setEditingId(data.id);
      setWasArchived(canPublish && data.status === 'archived');
      setForm({ title: data.title, description: data.description, summary: data.summary || '', category: data.category, status: data.status === 'published' ? 'published' : 'draft', is_featured: canFeature && data.isFeatured });
      setExistingImage(data.imageUrl || '');
      setPreview(data.imageUrl || '');
      setImageFile(null);
      setEditor(true);
    } catch (error) {
      setNotice({ error: true, text: errorMessage(error) });
    }
  }

  async function savePost(event, nextStatus) {
    event.preventDefault();
    if (form.title.trim().length < 2 || form.description.trim().length < 2) {
      setFormError('Enter a title and description with at least two characters.');
      return;
    }
    setSaving(true);
    setFormError('');
    const payload = new FormData();
    payload.append('title', form.title.trim());
    payload.append('description', form.description.trim());
    payload.append('summary', form.summary.trim());
    payload.append('category', form.category);
    if (canPublish) payload.append('status', nextStatus);
    if (canFeature) payload.append('is_featured', String(form.is_featured));
    if (imageFile) payload.append('image', imageFile);
    try {
      await apiClient.request({
        url: editingId ? `${apiBasePath}/${encodeURIComponent(editingId)}` : apiBasePath,
        method: editingId ? 'PUT' : 'POST',
        data: payload,
      });
      closeEditor(true);
      const notice = canPublish
        ? (nextStatus === 'published' ? 'Post published.' : 'Post saved as a draft.')
        : 'Post saved. An Administrator must approve it before publication.';
      setNotice({ text: notice });
      await loadPosts();
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function togglePost(post, action) {
    try {
      const response = await apiClient.patch(`${apiBasePath}/${encodeURIComponent(post.id)}/${action}`);
      setPosts((current) => current.map((item) => Number(item.id) === Number(post.id) ? response.data.data : item));
      const notice = action === 'feature'
        ? (response.data.data.isFeatured ? 'Post featured.' : 'Post unfeatured.')
        : action === 'archive'
          ? (response.data.data.status === 'archived' ? 'Post archived.' : 'Post restored.')
          : (response.data.data.status === 'published' ? 'Post published.' : 'Post unpublished.');
      setNotice({ text: notice });
      if (status && response.data.data.status !== status) await loadPosts();
    } catch (error) {
      setNotice({ error: true, text: errorMessage(error) });
    }
  }

  async function deletePost() {
    if (!deleteTarget) return;
    try {
      await apiClient.delete(`${apiBasePath}/${encodeURIComponent(deleteTarget.id)}`);
      setDeleteTarget(null);
      setNotice({ text: 'Post deleted.' });
      await loadPosts();
    } catch (error) {
      setNotice({ error: true, text: errorMessage(error) });
    }
  }

  return <section className="admin-posts">
    <header className="admin-posts-heading"><div><p className="eyebrow">EDITORIAL</p><h1>Posts &amp; Announcements</h1><p>{canPublish ? 'Publish updates for the EventHub homepage and customer dashboard.' : 'Submit posts for Administrator review before they appear to Customers.'}</p></div><button className="button" type="button" onClick={openCreate}><Plus size={17}/>Create Post</button></header>
    {notice && <div className={`admin-posts-notice${notice.error ? ' error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</div>}
    {capabilities && (!capabilities.archiving || !capabilities.viewCounts) && <p className="admin-posts-schema-note" role="status">Post archiving and view tracking will be available after the ordered Posts database migration is applied.</p>}
    <div className="admin-posts-toolbar">
      <form className="admin-posts-search" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setPage(1); }}><label className="sr-only" htmlFor="admin-post-search">Search posts</label><input id="admin-post-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title or description"/><button className="button secondary small" type="submit"><Search size={15}/>Search</button></form>
      <label className="sr-only" htmlFor="admin-post-category">Filter by category</label><select id="admin-post-category" value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}><option value="">All categories</option>{POST_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select>
      <label className="sr-only" htmlFor="admin-post-status">Filter by status</label><select id="admin-post-status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option><option value="draft">{canPublish ? 'Draft' : 'Pending review'}</option><option value="published">Published</option><option value="archived" disabled={capabilities == null || !capabilities.archiving}>Archived</option></select>
    </div>
    <div className="admin-posts-table-wrap"><table className="admin-posts-table"><thead><tr><th>Image</th><th>Post</th><th>Category</th><th>Status</th>{canFeature && <th>Featured</th>}<th>Date</th><th>Views</th><th>Actions</th></tr></thead><tbody>
      {loading && <tr><td colSpan={canFeature ? 8 : 7}><div className="loading" role="status"><span className="spinner"/>Loading posts…</div></td></tr>}
      {!loading && !posts.length && <tr><td colSpan={canFeature ? 8 : 7}><div className="homepage-content-state"><strong>No posts found</strong><p>Create a post to share updates.</p></div></td></tr>}
      {!loading && posts.map((post) => <tr key={post.id}>
        <td>{post.imageUrl ? <HomepageImage className="admin-posts-thumb" src={post.imageUrl} alt=""/> : <BookOpen size={20} aria-label="No image"/>}</td>
        <td className="admin-posts-row-title">{post.title}<small>{post.summary}</small></td>
        <td>{post.category}</td><td><span className={`homepage-content-status ${post.status}`}>{!canPublish && post.status === 'draft' ? 'Pending review' : post.status}</span></td>
        {canFeature && <td><span aria-label={post.isFeatured ? 'Featured' : 'Not featured'}>{post.isFeatured ? '★' : '☆'}</span></td>}<td>{dateLabel(post.publishedAt || post.createdAt)}</td>
        <td title={post.viewCount == null ? 'View tracking requires the posts database migration.' : undefined}>{post.viewCount == null ? '—' : new Intl.NumberFormat().format(post.viewCount)}</td>
        <td><div className="admin-posts-actions">
          <button type="button" aria-label={`Edit ${post.title}`} title="Edit" onClick={() => void openEdit(post)}><Pencil size={16}/></button>
          {canPublish && <button type="button" aria-label={post.status === 'published' ? `Unpublish ${post.title}` : `Publish ${post.title}`} title={post.status === 'published' ? 'Unpublish' : 'Publish'} onClick={() => void togglePost(post, 'publish')}><Eye size={16}/></button>}
          {canFeature && <button type="button" aria-label={post.isFeatured ? `Unfeature ${post.title}` : `Feature ${post.title}`} title={post.isFeatured ? 'Unfeature' : 'Feature'} onClick={() => void togglePost(post, 'feature')}><Star size={16} fill={post.isFeatured ? 'currentColor' : 'none'}/></button>}
          <button type="button" disabled={capabilities == null || !capabilities.archiving} aria-label={post.status === 'archived' ? `Restore ${post.title}` : `Archive ${post.title}`} title={capabilities == null || !capabilities.archiving ? 'Archive requires the Posts database migration' : post.status === 'archived' ? 'Restore' : 'Archive'} onClick={() => void togglePost(post, 'archive')}>{post.status === 'archived' ? <ArchiveRestore size={16}/> : <Archive size={16}/>}</button>
          <button type="button" aria-label={`Delete ${post.title}`} title="Delete" onClick={() => setDeleteTarget(post)}><Trash2 size={16}/></button>
        </div></td>
      </tr>)}
    </tbody></table></div>
    {pagination.totalPages > 1 && <nav className="admin-posts-pagination" aria-label="Post pages"><button className="button secondary small" disabled={page <= 1} type="button" onClick={() => setPage((value) => value - 1)}>Previous</button><span>Page {page} of {pagination.totalPages} · {pagination.total} posts</span><button className="button secondary small" disabled={page >= pagination.totalPages} type="button" onClick={() => setPage((value) => value + 1)}>Next</button></nav>}

    {editor && <div className="homepage-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeEditor()}>
      <form className="homepage-content-dialog admin-posts-editor" onSubmit={(event) => void savePost(event, form.status)}>
        <button className="homepage-content-close" type="button" aria-label="Close post editor" onClick={closeEditor}><X size={19}/></button>
        <p className="eyebrow">{editingId ? 'EDIT POST' : 'NEW POST'}</p><h2>{editingId ? 'Edit post' : 'Create a post'}</h2>
        {wasArchived && <p className="muted" role="note">Saving this archived post will restore it as a draft.</p>}
        {formError && <p className="alert error" role="alert">{formError}</p>}
        <div className="admin-posts-editor-grid">
          <div className="field wide"><span>Image upload</span><div className={`posts-editor-upload${dragging ? ' dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); setImage(event.dataTransfer.files[0]); }}>
            {preview ? <HomepageImage className="posts-editor-preview" src={preview} alt="Post preview"/> : <span className="posts-editor-preview" role="img" aria-label="No image selected"/>}
            <div><label className="button secondary small"><Upload size={15}/>Choose image<input hidden type="file" accept=".jpg,.png,.webp,image/jpeg,image/png,image/webp" onChange={(event) => setImage(event.target.files[0])}/></label><p className="muted">Drop a JPG, PNG, or WebP image here (max 5 MB).</p></div>
          </div></div>
          <label className="field wide"><span>Title</span><input required minLength="2" maxLength="200" value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}/></label>
          <label className="field wide"><span>Description ({form.description.length}/20,000)</span><textarea required minLength="2" maxLength="20000" rows="7" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>
          <label className="field wide"><span>Summary (optional, max 200)</span><textarea maxLength="200" rows="2" value={form.summary} onChange={(event) => setForm((current) => ({ ...current, summary: event.target.value }))}/><small>{form.summary.length}/200 characters. Leave empty to generate from the description.</small></label>
          <label className="field"><span>Category</span><select value={form.category} onChange={(event) => setForm((current) => ({ ...current, category: event.target.value }))}>{POST_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></label>
          {(canPublish || canFeature) && <div className="field"><span>Publication</span><div className="posts-editor-toggles">{canPublish && <label><input type="checkbox" checked={form.status === 'published'} onChange={(event) => setForm((current) => ({ ...current, status: event.target.checked ? 'published' : 'draft' }))}/> Publish</label>}{canFeature && <label><input type="checkbox" checked={form.is_featured} onChange={(event) => setForm((current) => ({ ...current, is_featured: event.target.checked }))}/> Feature</label>}</div></div>}
        </div>
        <div className="admin-posts-editor-actions"><button className="button secondary" type="button" disabled={saving} onClick={closeEditor}>Cancel</button><button className="button secondary" type="button" disabled={saving} onClick={(event) => void savePost(event, 'draft')}>{saving ? 'Saving…' : canPublish ? 'Save as Draft' : 'Submit for Review'}</button>{canPublish && <button className="button" type="button" disabled={saving} onClick={(event) => void savePost(event, 'published')}>{saving ? 'Saving…' : 'Publish'}</button>}</div>
      </form>
    </div>}
    {deleteTarget && <div className="homepage-content-overlay"><section className="homepage-content-confirm" role="alertdialog" aria-modal="true" aria-labelledby="delete-post-title"><h2 id="delete-post-title">Delete this post?</h2><p><strong>{deleteTarget.title}</strong> and its uploaded image will be permanently removed.</p><div><button className="button secondary" type="button" onClick={() => setDeleteTarget(null)}>Cancel</button><button className="button danger" type="button" onClick={() => void deletePost()}>Delete</button></div></section></div>}
  </section>;
}
