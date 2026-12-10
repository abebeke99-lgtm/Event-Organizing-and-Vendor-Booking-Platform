import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  BadgeCheck,
  Camera,
  CheckCircle2,
  ChevronDown,
  Eye,
  ImagePlus,
  LoaderCircle,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { translate, useLanguage } from './language.js';
import './providerPosts.css';

const emptyPost = () => ({
  title: '',
  description: '',
  postType: 'product',
  category: '',
  price: '',
  availability: '',
  businessContact: '',
  location: '',
  visibility: 'public',
});

const acceptedImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maximumImageBytes = 5 * 1024 * 1024;
const maximumImages = 5;
const previewModes = ['homepage', 'discover', 'listing', 'details'];

function getErrorMessage(error) {
  return error?.message || 'Something went wrong. Please try again.';
}

function approvalLabel(post, t) {
  if (post.approvalStatus === 'pending') return t('pending');
  if (post.approvalStatus === 'rejected') return t('rejected');
  if (post.status === 'published' && post.approvalStatus === 'approved') return t('published');
  return t('draft');
}

function PostEditorSection({
  number,
  title,
  description,
  open,
  onToggle,
  onClear,
  clearLabel,
  sectionRef,
  children,
}) {
  return (
    <section className={`provider-post-editor-section${open ? ' is-open' : ''}`} ref={sectionRef}>
      <header className="provider-post-editor-section-header">
        <button
          type="button"
          className="provider-post-editor-section-toggle"
          aria-expanded={open}
          onClick={onToggle}
        >
          <span className="provider-post-editor-section-number">{number}</span>
          <span className="provider-post-editor-section-title">
            <strong>{title}</strong>
            <small>{description}</small>
          </span>
          <ChevronDown className={open ? 'is-expanded' : ''} size={19}/>
        </button>
        {open && <button className="provider-post-clear-section" type="button" onClick={onClear}>{clearLabel}</button>}
      </header>
      {open && <div className="provider-post-editor-section-body">{children}</div>}
    </section>
  );
}

export default function ProviderPosts({ providerName = '', onNavigate }) {
  const language = useLanguage();
  const t = useCallback((key) => translate(`provider.posts.${key}`, language), [language]);
  const [posts, setPosts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [activeFilter, setActiveFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [editor, setEditor] = useState(null);
  const [values, setValues] = useState(emptyPost);
  const [images, setImages] = useState([]);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewMode, setPreviewMode] = useState('details');
  const [uploadProgress, setUploadProgress] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [expandedSections, setExpandedSections] = useState([1, 2]);
  const savingRef = useRef(false);
  const idempotencyKeyRef = useRef(null);
  const previewUrlsRef = useRef(new Set());
  const draggedImageRef = useRef(null);
  const sectionRefs = useRef({});
  const initialSnapshotRef = useRef(null);
  const createOnRoute = window.location.pathname === '/provider/new-post';
  const baseline = initialSnapshotRef.current;
  const isDirty = Boolean(editor && baseline && (
    JSON.stringify(values) !== JSON.stringify(baseline.values)
    || images.length !== baseline.images.length
    || images.some((image, index) => image.file || image.existingIndex !== baseline.images[index]?.existingIndex)
  ));

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [postResponse, categoryResponse] = await Promise.all([
        apiClient.get('/provider/posts', { params: { limit: 50 } }),
        apiClient.get('/content-categories'),
      ]);
      setPosts(postResponse.data?.data || []);
      setCategories(categoryResponse.data?.data || []);
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
    if (createOnRoute) startCreate();
    return () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current.clear();
    };
  // The direct New Post route opens the editor; the legacy posts route remains the management list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createOnRoute, loadWorkspace]);

  function startCreate() {
    const nextValues = emptyPost();
    idempotencyKeyRef.current = globalThis.crypto?.randomUUID?.() || null;
    setEditor({ id: null, publicationStatus: 'unsaved' });
    setValues(nextValues);
    setImages([]);
    initialSnapshotRef.current = { values: nextValues, images: [] };
    setExpandedSections([1, 2]);
    setFormError('');
    setFieldErrors({});
    setSuccessMessage('');
    setUploadProgress(null);
  }

  function startEdit(post) {
    idempotencyKeyRef.current = null;
    const nextValues = {
      title: post.title || '',
      description: post.description || '',
      postType: post.postType || 'business',
      category: post.category || '',
      price: post.price == null ? '' : String(post.price),
      availability: post.availability || '',
      businessContact: post.businessContact || '',
      location: post.location || '',
      visibility: post.visibility || 'public',
    };
    const nextImages = (post.imageUrls || []).map((url, existingIndex) => ({
      url,
      existingIndex,
      file: null,
    }));
    setEditor({
      id: post.id,
      publicationStatus: post.approvalStatus || post.status || 'draft',
      promotionStatus: post.promotionStatus || 'none',
      visibility: post.visibility || 'public',
    });
    setValues(nextValues);
    setImages(nextImages);
    initialSnapshotRef.current = {
      values: nextValues,
      images: nextImages.map((image) => ({ existingIndex: image.existingIndex })),
    };
    setExpandedSections([1, 2]);
    setFormError('');
    setFieldErrors({});
    setSuccessMessage('');
    setUploadProgress(null);
  }

  function updateField(event) {
    const { name, value } = event.target;
    setValues((current) => ({ ...current, [name]: value }));
    setFieldErrors((current) => ({ ...current, [name]: '' }));
    setEditor((current) => current ? { ...current, publicationStatus: 'unsaved' } : current);
  }

  function toggleSection(section) {
    setExpandedSections((current) => current.includes(section)
      ? current.filter((value) => value !== section)
      : [...current, section]);
  }

  function clearSection(section) {
    const fields = {
      1: ['title', 'postType', 'description'],
      2: ['category', 'price', 'availability'],
      3: ['businessContact', 'location'],
      4: ['visibility'],
    }[section];
    if (!fields) return;
    setValues((current) => fields.reduce((next, key) => ({ ...next, [key]: emptyPost()[key] }), current));
    setFieldErrors((current) => fields.reduce((next, key) => ({ ...next, [key]: '' }), current));
    setEditor((current) => current ? { ...current, publicationStatus: 'unsaved' } : current);
  }

  function leaveEditor() {
    if (isDirty && !window.confirm(t('confirmDiscard'))) return;
    if (createOnRoute) onNavigate?.();
    else setEditor(null);
  }

  useEffect(() => {
    if (!isDirty) return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [isDirty]);

  function addImages(event) {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';
    const errors = [];
    const valid = [];
    selected.forEach((file) => {
      if (!acceptedImageTypes.has(file.type)) {
        errors.push(`${file.name}: ${t('imageFormatError')}`);
      } else if (file.size > maximumImageBytes) {
        errors.push(`${file.name}: ${t('imageSizeError')}`);
      } else {
        valid.push(file);
      }
    });
    const available = Math.max(0, maximumImages - images.length);
    const acceptedFiles = valid.slice(0, available);
    if (valid.length > available) errors.push(t('imageCountError'));
    setFormError(errors.join(' '));
    if (acceptedFiles.length) setEditor((current) => current ? { ...current, publicationStatus: 'unsaved' } : current);
    setImages((current) => {
      const newImages = acceptedFiles.map((file) => {
        const url = URL.createObjectURL(file);
        previewUrlsRef.current.add(url);
        return { file, url, existingIndex: null };
      });
      return [...current, ...newImages];
    });
  }

  function removeImage(index) {
    setEditor((current) => current ? { ...current, publicationStatus: 'unsaved' } : current);
    setImages((current) => {
      const removed = current[index];
      if (removed?.file) {
        URL.revokeObjectURL(removed.url);
        previewUrlsRef.current.delete(removed.url);
      }
      return current.filter((_image, imageIndex) => imageIndex !== index);
    });
  }

  function moveImage(fromIndex, toIndex) {
    setEditor((current) => current ? { ...current, publicationStatus: 'unsaved' } : current);
    setImages((current) => {
      if (toIndex < 0 || toIndex >= current.length || fromIndex === toIndex) return current;
      const reordered = [...current];
      const [moved] = reordered.splice(fromIndex, 1);
      reordered.splice(toIndex, 0, moved);
      return reordered;
    });
  }

  function setPrimaryImage(index) {
    if (index > 0) moveImage(index, 0);
  }

  function openPreview(post = values) {
    setPreview({
      ...post,
      imageUrls: post.imageUrls || images.map((image) => image.url),
      providerName: providerName || t('yourBusiness'),
    });
    setPreviewMode('details');
  }

  function validateForm() {
    const errors = {};
    if (values.title.trim().length < 2 || values.title.trim().length > 200) errors.title = t('titleError');
    if (values.description.trim().length < 2 || values.description.trim().length > 20000) {
      errors.description = t('descriptionError');
    }
    if (!values.category) errors.category = t('categoryError');
    if (values.price !== '' && (!Number.isFinite(Number(values.price))
      || Number(values.price) < 0 || Number(values.price) > 9999999999.99
      || !/^\d+(?:\.\d{1,2})?$/.test(String(values.price)))) {
      errors.price = t('priceError');
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      const field = Object.keys(errors)[0];
      const section = ['title', 'postType', 'description'].includes(field)
        ? 1
        : ['category', 'price', 'availability'].includes(field)
          ? 2
          : ['businessContact', 'location'].includes(field) ? 3 : 4;
      setExpandedSections((current) => current.includes(section) ? current : [...current, section]);
      requestAnimationFrame(() => sectionRefs.current[section]?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
    return Object.keys(errors).length === 0;
  }

  async function savePost(action) {
    if (savingRef.current) return;
    if (!validateForm()) return;
    savingRef.current = true;
    setBusy(true);
    setUploadProgress(0);
    setFormError('');
    const data = new FormData();
    Object.entries({
      ...values,
      title: values.title.trim(),
      description: values.description.trim(),
      currency: 'ETB',
      ...(editor.id ? {
        retainedImageIndexes: JSON.stringify(
          images.filter((image) => image.existingIndex !== null).map((image) => image.existingIndex),
        ),
      } : {}),
    }).forEach(([key, value]) => data.append(key, value));
    const newImages = images.filter((image) => image.file);
    newImages.forEach(({ file }) => data.append('images', file));
    if (editor.id) {
      let uploadIndex = 0;
      const imageOrder = images.map((image) => {
        if (image.existingIndex !== null) return `existing:${image.existingIndex}`;
        const token = `upload:${uploadIndex}`;
        uploadIndex += 1;
        return token;
      });
      data.append('imageOrder', JSON.stringify(imageOrder));
    }

    const requestOptions = {
      onUploadProgress: (event) => {
        if (event.total) setUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      },
    };

    try {
      let savedPost;
      if (editor.id) {
        const response = await apiClient.put(`/provider/posts/${editor.id}`, data, requestOptions);
        savedPost = response.data.data;
      } else {
        const requestKey = idempotencyKeyRef.current;
        if (!requestKey) throw new Error(t('secureSubmissionUnavailable'));
        const response = await apiClient.post('/provider/posts', data, {
          ...requestOptions,
          headers: { 'Idempotency-Key': requestKey },
        });
        savedPost = response.data.data;
      }
      const markSaved = (post) => {
        const savedValues = {
          ...values,
          price: post.price == null ? values.price : String(post.price),
        };
        const savedImages = (post.imageUrls || images.map((image) => image.url)).map((url, existingIndex) => ({
          url,
          existingIndex,
          file: null,
        }));
        setValues(savedValues);
        setImages(savedImages);
        initialSnapshotRef.current = {
          values: savedValues,
          images: savedImages.map((image) => ({ existingIndex: image.existingIndex })),
        };
        idempotencyKeyRef.current = null;
        setEditor({
          id: post.id,
          publicationStatus: post.approvalStatus || post.status || 'draft',
          promotionStatus: post.promotionStatus || 'none',
          visibility: post.visibility || values.visibility,
        });
      };
      markSaved(savedPost);
      if (action === 'publish') {
        try {
          const response = await apiClient.post(`/provider/posts/${savedPost.id}/submit`);
          savedPost = response.data.data;
          markSaved(savedPost);
        } catch (error) {
          setFormError(`${t('savedButReviewFailed')} ${getErrorMessage(error)}`);
          await loadWorkspace();
          return;
        }
      }
      setUploadProgress(100);
      setSuccessMessage(action === 'publish' ? t('reviewSubmitted') : t('draftSaved'));
      await loadWorkspace();
      setPreview(null);
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      savingRef.current = false;
      setBusy(false);
      setUploadProgress(null);
    }
  }

  async function deletePost(post) {
    if (!window.confirm(t('confirmDelete'))) return;
    setFormError('');
    try {
      await apiClient.delete(`/provider/posts/${post.id}`);
      await loadWorkspace();
    } catch (error) {
      setFormError(getErrorMessage(error));
    }
  }

  async function requestFeatured(post) {
    setFormError('');
    try {
      await apiClient.post(`/provider/posts/${post.id}/promotion-requests`, { placement: 'featured' });
      setSuccessMessage(t('featuredRequestSubmitted'));
      await loadWorkspace();
    } catch (error) {
      setFormError(getErrorMessage(error));
    }
  }

  const visiblePosts = posts.filter((post) => {
    if (activeFilter === 'published') return post.status === 'published' && post.approvalStatus === 'approved';
    if (activeFilter === 'draft') return post.approvalStatus === 'draft';
    if (activeFilter === 'pending') return post.approvalStatus === 'pending';
    if (activeFilter === 'rejected') return post.approvalStatus === 'rejected';
    return true;
  });

  return (
    <section className="provider-posts-workspace">
      <header className="provider-posts-heading">
        <div className="provider-posts-heading-copy">
          {editor && <button className="provider-posts-back" type="button" onClick={leaveEditor}>
            <ArrowLeft size={17}/>{t('backToDashboard')}
          </button>}
          {!editor && <p className="provider-posts-eyebrow">{t('eyebrow')}</p>}
          <h1>{editor ? (editor.id ? t('editTitle') : t('createTitle')) : t('pageTitle')}</h1>
          <p>{t('pageDescription')}</p>
        </div>
        {editor ? <div className="provider-post-publication-status" role="status">
          <span>{t('publicationStatus')}</span>
          <strong><CheckCircle2 size={16}/>{t(editor.publicationStatus === 'unsaved'
            ? 'unsavedDraft'
            : editor.publicationStatus === 'pending'
              ? 'pending'
              : editor.publicationStatus === 'rejected'
                ? 'rejected'
                : ['approved', 'published'].includes(editor.publicationStatus) ? 'published' : 'draft')}</strong>
        </div> : <button className="provider-posts-primary" onClick={startCreate} type="button">
          <Plus size={18}/>{t('newPost')}
        </button>}
      </header>

      {successMessage && <p className="provider-posts-success" role="status"><CheckCircle2 size={18}/>{successMessage}</p>}
      {formError && <p className="provider-posts-alert" role="alert">{formError}</p>}
      {loadError && <p className="provider-posts-alert" role="alert">{loadError}</p>}
      {!editor && <div className="provider-posts-promotion-note"><BadgeCheck size={18}/><span>{t('promotionDisclosure')}</span></div>}

      {editor ? (
        <>
          <form className="provider-post-form" onSubmit={(event) => event.preventDefault()}>
            <div className="provider-post-editor-layout">
              <div className="provider-post-editor-main">
                <div className="provider-post-editor-card">
                  <PostEditorSection
                    number="01"
                    title={t('section1Title')}
                    description={t('section1Description')}
                    open={expandedSections.includes(1)}
                    onToggle={() => toggleSection(1)}
                    onClear={() => clearSection(1)}
                    clearLabel={t('clearSection')}
                    sectionRef={(node) => { sectionRefs.current[1] = node; }}
                  >
                    <div className="provider-post-form-grid">
                      <label className="provider-post-form-wide">
                        <span>{t('postTitle')} *</span>
                        <input name="title" value={values.title} onChange={updateField} maxLength={200} required/>
                        {fieldErrors.title && <small>{fieldErrors.title}</small>}
                      </label>
                      <label>
                        <span>{t('postType')} *</span>
                        <select name="postType" value={values.postType} onChange={updateField} required>
                          <option value="product">{t('product')}</option>
                          <option value="service">{t('service')}</option>
                          <option value="business">{t('business')}</option>
                        </select>
                      </label>
                      <label className="provider-post-form-wide">
                        <span>{t('postDescription')} *</span>
                        <textarea name="description" rows={6} value={values.description} onChange={updateField} maxLength={20000} required/>
                        {fieldErrors.description && <small>{fieldErrors.description}</small>}
                      </label>
                    </div>
                  </PostEditorSection>

                  <PostEditorSection
                    number="02"
                    title={t('section2Title')}
                    description={t('section2Description')}
                    open={expandedSections.includes(2)}
                    onToggle={() => toggleSection(2)}
                    onClear={() => clearSection(2)}
                    clearLabel={t('clearSection')}
                    sectionRef={(node) => { sectionRefs.current[2] = node; }}
                  >
                    <div className="provider-post-form-grid">
                      <label>
                        <span>{t('category')} *</span>
                        <select name="category" value={values.category} onChange={updateField} required>
                          <option value="">{t('chooseCategory')}</option>
                          {categories.map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}
                        </select>
                        {fieldErrors.category && <small>{fieldErrors.category}</small>}
                        {!loading && categories.length === 0 && !loadError && <small>{t('categoriesUnavailable')}</small>}
                      </label>
                      <label>
                        <span>{t('price')}</span>
                        <div className="provider-post-price-field">
                          <input name="price" type="number" min="0" max="9999999999.99" step="0.01" value={values.price} onChange={updateField}/>
                          <span>ETB</span>
                        </div>
                        {fieldErrors.price && <small>{fieldErrors.price}</small>}
                      </label>
                      <label className="provider-post-form-wide">
                        <span>{t('availability')}</span>
                        <input name="availability" value={values.availability} onChange={updateField} maxLength={200} placeholder={t('availabilityHint')}/>
                      </label>
                    </div>
                  </PostEditorSection>

                  <PostEditorSection
                    number="03"
                    title={t('section3Title')}
                    description={t('section3Description')}
                    open={expandedSections.includes(3)}
                    onToggle={() => toggleSection(3)}
                    onClear={() => clearSection(3)}
                    clearLabel={t('clearSection')}
                    sectionRef={(node) => { sectionRefs.current[3] = node; }}
                  >
                    <div className="provider-post-form-grid">
                      <label>
                        <span>{t('contact')}</span>
                        <input name="businessContact" value={values.businessContact} onChange={updateField} maxLength={500}/>
                      </label>
                      <label>
                        <span>{t('location')}</span>
                        <input name="location" value={values.location} onChange={updateField} maxLength={200}/>
                      </label>
                    </div>
                  </PostEditorSection>

                  <PostEditorSection
                    number="04"
                    title={t('section4Title')}
                    description={t('section4Description')}
                    open={expandedSections.includes(4)}
                    onToggle={() => toggleSection(4)}
                    onClear={() => clearSection(4)}
                    clearLabel={t('clearSection')}
                    sectionRef={(node) => { sectionRefs.current[4] = node; }}
                  >
                    <div className="provider-post-form-grid">
                      <label>
                        <span>{t('visibility')}</span>
                        <select name="visibility" value={values.visibility} onChange={updateField}>
                          <option value="public">{t('public')}</option>
                          <option value="unlisted">{t('unlisted')}</option>
                        </select>
                      </label>
                    </div>
                    <section className="provider-post-promotion-card" aria-labelledby="provider-post-promotion-title">
                      <div className="provider-post-promotion-icon"><BadgeCheck size={20}/></div>
                      <div>
                        <h3 id="provider-post-promotion-title">{t('promotionHeading')}</h3>
                        <p>{t('promotionShort')}</p>
                      </div>
                    </section>
                  </PostEditorSection>

                  <div className="provider-post-form-actions">
                    <button type="button" className="provider-post-secondary" onClick={() => openPreview()}>
                      <Eye size={17}/>{t('preview')}
                    </button>
                    <span className="provider-post-action-spacer"/>
                    <button type="button" className="provider-post-secondary" onClick={leaveEditor} disabled={busy}>
                      {t('cancel')}
                    </button>
                    <button type="button" className="provider-post-secondary" onClick={() => savePost('draft')} disabled={busy}>
                      {busy ? <LoaderCircle size={16} className="provider-post-spinner"/> : <Save size={16}/>}
                      {busy ? t('saving') : t('saveDraft')}
                    </button>
                    <button type="button" className="provider-post-primary" onClick={() => savePost('publish')} disabled={busy}>
                      {busy ? <LoaderCircle size={16} className="provider-post-spinner"/> : <BadgeCheck size={16}/>}
                      {busy ? t('saving') : t('publishPost')}
                    </button>
                  </div>
                </div>
              </div>

              <aside className="provider-post-editor-sidebar">
                <section className="provider-post-upload-card" aria-labelledby="provider-post-upload-title">
                  <div className="provider-post-sidebar-heading">
                    <h2 id="provider-post-upload-title">{t('images')}</h2>
                    {images.length > 0 && <span>{images.length} {t('of')} {maximumImages} {t('imagesCount')}</span>}
                  </div>
                  <div
                    className={`provider-post-dropzone${isDragging ? ' is-dragging' : ''}`}
                    onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setIsDragging(false);
                      addImages({ target: { files: event.dataTransfer.files, value: '' } });
                    }}
                  >
                    <span className="provider-post-dropzone-icon"><Upload size={22}/></span>
                    <strong>{t('dropImages')}</strong>
                    <p>{t('imageHelp')}</p>
                    <div className="provider-post-upload-actions">
                      <label className="provider-post-upload-button">
                        <Camera size={17}/>{t('takePhoto')}
                        <input type="file" accept="image/*" capture="environment" onChange={addImages} aria-label={t('takePhoto')}/>
                      </label>
                      <label className="provider-post-upload-button secondary">
                        <ImagePlus size={17}/>{t('chooseImages')}
                        <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={addImages} aria-label={t('chooseImages')}/>
                      </label>
                    </div>
                  </div>
                  {uploadProgress !== null && <div className="provider-post-upload-progress" role="progressbar"
                    aria-label={t('imageUploadProgress')} aria-valuemin="0" aria-valuemax="100" aria-valuenow={uploadProgress}>
                    <span style={{ width: `${uploadProgress}%` }}/><small>{t('imageUploadProgress')} {uploadProgress}%</small>
                  </div>}
                  <div className="provider-post-image-grid" aria-live="polite">
                    {images.map((image, index) => <div
                      className="provider-post-image-preview"
                      key={`${image.url}-${index}`}
                      draggable
                      onDragStart={() => { draggedImageRef.current = index; }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (draggedImageRef.current !== null) moveImage(draggedImageRef.current, index);
                        draggedImageRef.current = null;
                      }}
                      onDragEnd={() => { draggedImageRef.current = null; }}
                    >
                      <img src={image.url} alt={`${t('imagePreview')} ${index + 1}`}/>
                      {index === 0
                        ? <span className="provider-post-primary-image">{t('primaryImage')}</span>
                        : <button className="provider-post-make-primary" onClick={() => setPrimaryImage(index)} type="button">
                          {t('makePrimary')}
                        </button>}
                      <div className="provider-post-image-actions">
                        <button aria-label={`${t('moveImageEarlier')} ${index + 1}`} onClick={() => moveImage(index, index - 1)} type="button" disabled={index === 0}>
                          <ArrowUp size={15}/>
                        </button>
                        <button aria-label={`${t('moveImageLater')} ${index + 1}`} onClick={() => moveImage(index, index + 1)} type="button" disabled={index === images.length - 1}>
                          <ArrowDown size={15}/>
                        </button>
                        <button aria-label={`${t('removeImage')} ${index + 1}`} onClick={() => removeImage(index)} type="button">
                          <X size={16}/>
                        </button>
                      </div>
                    </div>)}
                  </div>
                </section>

                <section className="provider-post-live-card" aria-labelledby="provider-post-live-title">
                  <div className="provider-post-sidebar-heading">
                    <div>
                      <h2 id="provider-post-live-title">{t('livePreview')}</h2>
                      <p>{t('livePreviewHint')}</p>
                    </div>
                  </div>
                  <div className="provider-post-preview-tabs compact" role="tablist" aria-label={t('previewModes')}>
                    {previewModes.map((mode) => (
                      <button type="button" role="tab" aria-selected={previewMode === mode}
                        className={previewMode === mode ? 'active' : ''} key={mode} onClick={() => setPreviewMode(mode)}>
                        {t(`preview${mode[0].toUpperCase()}${mode.slice(1)}`)}
                      </button>
                    ))}
                  </div>
                  <article className={`provider-post-live-preview preview-${previewMode}`}>
                    {images[0]
                      ? <img className="provider-post-live-image" src={images[0].url} alt={values.title || t('imagePreview')}/>
                      : <div className="provider-post-live-image-placeholder"><ImagePlus size={25}/></div>}
                    <div className="provider-post-live-copy">
                      <div className="provider-post-preview-meta">
                        <span className="provider-post-preview-category">{values.category || t('category')}</span>
                        <span>{providerName || t('yourBusiness')}</span>
                      </div>
                      <h3>{values.title || t('previewTitle')}</h3>
                      <p>{values.description || t('previewDescription')}</p>
                      <div className="provider-post-preview-footer">
                        {values.price !== '' ? <strong>{values.price} ETB</strong> : <strong>{t('contactForPrice')}</strong>}
                        {values.availability && <span>{values.availability}</span>}
                      </div>
                    </div>
                  </article>
                  <button type="button" className="provider-post-secondary provider-post-open-preview" onClick={() => openPreview()}>
                    <Eye size={16}/>{t('preview')}
                  </button>
                </section>
              </aside>
            </div>
          </form>
        </>
      ) : (
        <>
          <div className="provider-posts-filters" role="tablist" aria-label={t('postFilters')}>
            {['all', 'published', 'draft', 'pending', 'rejected'].map((filter) => (
              <button
                type="button"
                role="tab"
                aria-selected={activeFilter === filter}
                className={activeFilter === filter ? 'active' : ''}
                key={filter}
                onClick={() => setActiveFilter(filter)}
              >
                {t(filter === 'all' ? 'allPosts' : filter === 'draft' ? 'drafts' : filter === 'pending' ? 'pending' : filter === 'rejected' ? 'rejected' : 'published')}
              </button>
            ))}
          </div>
          {loading ? <p className="provider-posts-empty">{t('loading')}</p>
            : visiblePosts.length === 0 ? <div className="provider-posts-empty"><ImagePlus size={25}/><p>{t('empty')}</p></div>
              : <div className="provider-posts-list">
                {visiblePosts.map((post) => <article className="provider-post-card" key={post.id}>
                  {post.imageUrl
                    ? <img className="provider-post-card-image" src={post.imageUrl} alt=""/>
                    : <div className="provider-post-card-image placeholder"><ImagePlus size={25}/></div>}
                  <div className="provider-post-card-main">
                    <div className="provider-post-card-title">
                      <h2>{post.title}</h2>
                      <span className={`provider-post-status status-${post.approvalStatus || post.status}`}>
                        {approvalLabel(post, t)}
                      </span>
                    </div>
                    <p>{post.summary || post.description}</p>
                    <div className="provider-post-card-meta">
                      <span>{post.category}</span>
                      <span>{t('views')}: {post.viewCount ?? 0}</span>
                      {post.promotionStatus === 'requested' && <span>{t('featuredRequested')}</span>}
                      {post.rejectionReason && <span className="provider-post-rejection">{t('rejectionReason')}: {post.rejectionReason}</span>}
                    </div>
                  </div>
                  <div className="provider-post-card-actions">
                    <button type="button" onClick={() => openPreview(post)} aria-label={t('preview')}><Eye size={17}/></button>
                    <button type="button" onClick={() => startEdit(post)} aria-label={t('edit')}><span>{t('edit')}</span></button>
                    {post.status === 'published' && post.approvalStatus === 'approved'
                      && post.visibility === 'public' && post.promotionStatus !== 'requested'
                      && <button type="button" onClick={() => requestFeatured(post)}>{t('requestFeatured')}</button>}
                    <button type="button" className="danger" onClick={() => deletePost(post)} aria-label={t('delete')}>
                      <Trash2 size={17}/>
                    </button>
                  </div>
                </article>)}
              </div>}
          {!loading && posts.length === 50 && <p className="provider-posts-limit">{t('listLimit')}</p>}
        </>
      )}

      {preview && <div className="provider-post-preview-backdrop" role="presentation" onClick={() => setPreview(null)}>
        <article className="provider-post-preview" role="dialog" aria-modal="true" aria-label={t('preview')} onClick={(event) => event.stopPropagation()}>
          <div className="provider-post-preview-header">
            <div>
              <span className="provider-post-preview-eyebrow">{t('preview')}</span>
              <h2>{t('previewModeTitle')}</h2>
            </div>
            <button type="button" className="provider-post-preview-close" onClick={() => setPreview(null)} aria-label={t('close')}><X size={19}/></button>
          </div>
          <div className="provider-post-preview-tabs" role="tablist" aria-label={t('previewModes')}>
            {previewModes.map((mode) => (
              <button type="button" role="tab" aria-selected={previewMode === mode}
                className={previewMode === mode ? 'active' : ''} key={mode} onClick={() => setPreviewMode(mode)}>
                {t(`preview${mode[0].toUpperCase()}${mode.slice(1)}`)}
              </button>
            ))}
          </div>
          <div className={`provider-post-preview-surface preview-${previewMode}`}>
            {(preview.imageUrls || []).length > 0
              ? <div className="provider-post-preview-images">
                {preview.imageUrls.map((url, index) => <img src={url} alt={`${preview.title || t('previewTitle')} ${index + 1}`} key={`${url}-${index}`}/>)}
              </div>
              : <div className="provider-post-preview-image-placeholder"><ImagePlus size={30}/></div>}
            <div className="provider-post-preview-content">
              <div className="provider-post-preview-meta">
                <span className="provider-post-preview-category">{preview.category || t('category')}</span>
                <span>{preview.providerName || providerName || t('yourBusiness')}</span>
              </div>
              <h3>{preview.title || t('previewTitle')}</h3>
              <p>{preview.description || t('previewDescription')}</p>
              <div className="provider-post-preview-footer">
                {preview.price !== '' && preview.price != null && <strong>{preview.price} ETB</strong>}
                {preview.availability && <span>{preview.availability}</span>}
              </div>
            </div>
          </div>
          <div className="provider-post-preview-actions">
            <button type="button" className="provider-post-secondary" onClick={() => {
              const post = preview;
              setPreview(null);
              if (post.id) startEdit(post);
            }}>{t('editPost')}</button>
            <button type="button" className="provider-post-primary" onClick={() => setPreview(null)}>{t('returnToForm')}</button>
          </div>
        </article>
      </div>}
    </section>
  );
}
