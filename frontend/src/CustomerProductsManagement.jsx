import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  Clock3,
  Eye,
  ImagePlus,
  LoaderCircle,
  Package,
  Pencil,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { translate, useLanguage } from './language.js';
import './customerProducts.css';

const EMPTY_FORM = {
  name: '',
  description: '',
  categoryId: '',
  price: '',
  availability: 'available',
  status: 'pending',
  imageUrl: '',
};
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function messageFor(error, fallback) {
  return error?.response?.data?.error || error?.response?.data?.message || error?.message || fallback;
}

function assetUrl(path) {
  const baseUrl = apiClient.defaults.baseURL;
  return path?.startsWith('/api/') && baseUrl && !baseUrl.startsWith('/')
    ? new URL(path, baseUrl).toString()
    : path;
}

function ProductImage({ src, alt, className = '' }) {
  const [failed, setFailed] = useState(false);
  const resolved = assetUrl(src);
  useEffect(() => setFailed(false), [resolved]);
  if (!resolved || failed) {
    return <div className={`customer-products-image-fallback ${className}`} aria-label={alt}>
      <ImagePlus size={24} aria-hidden="true"/>
    </div>;
  }
  return <img className={`customer-products-image ${className}`} src={resolved} alt={alt} loading="lazy" onError={() => setFailed(true)}/>;
}

function formatPrice(value, language) {
  return `${Number(value || 0).toLocaleString(language === 'am' ? 'am-ET' : 'en-ET', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ETB`;
}

function formatDate(value, language) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(language === 'am' ? 'am-ET' : 'en-ET', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function ProductStatus({ status, t }) {
  return <span className={`customer-products-status ${status}`}>{t(`customerProducts.${status}`)}</span>;
}

export default function CustomerProductsManagement({ api, onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [section, setSection] = useState('overview');
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [stats, setStats] = useState(null);
  const [pagination, setPagination] = useState(null);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [dataReady, setDataReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [image, setImage] = useState(null);
  const [imagePreview, setImagePreview] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [pendingProductId, setPendingProductId] = useState(null);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const createKey = useRef('');
  const imageInput = useRef(null);
  const pageSize = 12;

  const queryString = useMemo(() => new URLSearchParams({
    ...(section === 'all' && debouncedQuery ? { q: debouncedQuery } : {}),
    ...(section === 'all' && categoryFilter ? { categoryId: categoryFilter } : {}),
    ...(section === 'all' && statusFilter ? { status: statusFilter } : {}),
    sort: section === 'all' ? sort : 'newest',
    page: String(section === 'all' ? page : 1),
    pageSize: String(pageSize),
  }).toString(), [categoryFilter, debouncedQuery, page, section, sort, statusFilter]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    if (!image) {
      setImagePreview('');
      return undefined;
    }
    const objectUrl = URL.createObjectURL(image);
    setImagePreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [image]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setDataReady(false);
    setError('');
    Promise.all([
      api(`/customer/products?${queryString}`, { signal: controller.signal }),
      api('/customer/product-categories', { signal: controller.signal }),
    ]).then(([productResponse, categoryResponse]) => {
      if (!active) return;
      const actualStats = productResponse?.stats;
      const actualPagination = productResponse?.pagination;
      if (!Array.isArray(productResponse?.data)
        || !Array.isArray(categoryResponse?.data)
        || !actualStats
        || !['total', 'active', 'inactive', 'pending'].every((key) => Number.isInteger(actualStats[key]) && actualStats[key] >= 0)
        || !actualPagination
        || !['page', 'pageSize', 'total', 'totalPages'].every((key) => Number.isInteger(actualPagination[key]) && actualPagination[key] >= 0)) {
        throw new Error(t('customerProducts.loadError'));
      }
      setProducts(productResponse.data);
      setStats(actualStats);
      setPagination(actualPagination);
      setCategories(categoryResponse.data);
      setDataReady(true);
    }).catch((issue) => {
      if (active && issue?.name !== 'AbortError') {
        setError(messageFor(issue, t('customerProducts.loadError')));
      }
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api, language, queryString, refreshKey]);

  function showSection(nextSection) {
    setSection(nextSection);
    setError('');
    setNotice('');
    if (nextSection === 'overview') {
      setQuery('');
      setDebouncedQuery('');
      setCategoryFilter('');
      setStatusFilter('');
      setSort('newest');
      setPage(1);
    }
  }

  function clearForm() {
    setForm(EMPTY_FORM);
    setImage(null);
    setEditingId(null);
    setPendingProductId(null);
    createKey.current = '';
    if (imageInput.current) imageInput.current.value = '';
  }

  function chooseImage(event) {
    const file = event.target.files?.[0] || null;
    if (!file) {
      setImage(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError(t('customerProducts.imageTypeError'));
      setImage(null);
      event.target.value = '';
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError(t('customerProducts.imageSizeError'));
      setImage(null);
      event.target.value = '';
      return;
    }
    setError('');
    setImage(file);
  }

  async function openProduct(productId) {
    setError('');
    try {
      const response = await api(`/customer/products/${encodeURIComponent(productId)}`);
      if (!response?.data) throw new Error(t('customerProducts.loadError'));
      setSelectedProduct(response.data);
    } catch (issue) {
      setError(messageFor(issue, t('customerProducts.loadError')));
    }
  }

  async function editProduct(productId) {
    setError('');
    try {
      const response = await api(`/customer/products/${encodeURIComponent(productId)}`);
      const product = response?.data;
      if (!product) throw new Error(t('customerProducts.loadError'));
      setEditingId(product.id);
      setPendingProductId(null);
      setForm({
        name: product.name || '',
        description: product.description || '',
        categoryId: product.categoryId ? String(product.categoryId) : '',
        price: String(product.price ?? ''),
        availability: product.availability || 'unavailable',
        status: product.status || 'inactive',
        imageUrl: product.imageUrl || '',
      });
      setImage(null);
      setSection('add');
    } catch (issue) {
      setError(messageFor(issue, t('customerProducts.loadError')));
    }
  }

  async function saveProduct(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    const priceValue = String(form.price).trim();
    if (!form.name.trim() || !form.description.trim() || !form.categoryId || !priceValue) {
      setError(t('customerProducts.requiredError'));
      return;
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(priceValue) || !Number.isFinite(Number(priceValue)) || Number(priceValue) <= 0) {
      setError(t('customerProducts.priceError'));
      return;
    }
    let idempotencyKey = '';
    if (!editingId && !pendingProductId) {
      if (!createKey.current) {
        if (!globalThis.crypto?.randomUUID) {
          setError(t('customerProducts.saveError'));
          return;
        }
        createKey.current = globalThis.crypto.randomUUID();
      }
      idempotencyKey = createKey.current;
    }
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        categoryId: Number(form.categoryId),
        price: priceValue,
        availability: form.availability,
        status: form.status,
      };
      const previousProductId = editingId || pendingProductId;
      const response = previousProductId
        ? await api(`/customer/products/${encodeURIComponent(previousProductId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        : await api('/customer/products', {
          method: 'POST',
          body: JSON.stringify({ ...payload, idempotencyKey }),
        });
      const productId = response?.data?.id || previousProductId;
      if (!productId) throw new Error(t('customerProducts.saveError'));
      if (!previousProductId) setPendingProductId(productId);
      if (image) {
        try {
          await api(`/customer/products/${encodeURIComponent(productId)}/image`, {
            method: 'POST',
            body: image,
            headers: { 'Content-Type': image.type },
          });
        } catch (uploadIssue) {
          if (!previousProductId) setPendingProductId(productId);
          const detail = uploadIssue?.response?.data?.error;
          setError(detail
            ? `${t('customerProducts.imageUploadError')} ${detail}`
            : t('customerProducts.imageUploadError'));
          return;
        }
      }
      clearForm();
      setSection('all');
      setQuery('');
      setDebouncedQuery('');
      setCategoryFilter('');
      setStatusFilter('');
      setSort('newest');
      setPage(1);
      setNotice(previousProductId
        ? t('customerProducts.successUpdated')
        : t('customerProducts.successCreated'));
      setRefreshKey((current) => current + 1);
    } catch (issue) {
      setError(messageFor(issue, t('customerProducts.saveError')));
    } finally {
      setBusy(false);
    }
  }

  async function deleteProduct(product) {
    if (!window.confirm(t('customerProducts.confirmDelete'))) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await api(`/customer/products/${encodeURIComponent(product.id)}`, { method: 'DELETE' });
      setNotice(t('customerProducts.successDeleted'));
      setSelectedProduct(null);
      setRefreshKey((current) => current + 1);
    } catch (issue) {
      setError(messageFor(issue, t('customerProducts.deleteError')));
    } finally {
      setBusy(false);
    }
  }

  const sections = [
    ['overview', t('customerProducts.overview')],
    ['all', t('customerProducts.allProducts')],
    ['add', t('customerProducts.addProduct')],
    ['categories', t('customerProducts.categories')],
  ];
  const summaryCards = [
    ['total', t('customerProducts.total'), Package],
    ['active', t('customerProducts.active'), Tag],
    ['inactive', t('customerProducts.inactive'), Package],
    ['pending', t('customerProducts.pending'), Clock3],
  ];
  const recentProducts = [...products].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 5);
  const hasFilters = Boolean(query || categoryFilter || statusFilter);

  return <section className="customer-products-page" aria-labelledby="customer-products-title">
    <header className="customer-products-header">
      <div>
        <h1 id="customer-products-title">{t('customerProducts.title')}</h1>
        <p>{t('customerProducts.description')}</p>
      </div>
      <button className="customer-products-marketplace-link" type="button" onClick={() => onNavigate?.('product-marketplace')}>
        {t('customerProducts.browseMarketplace')} <ArrowRight size={17} aria-hidden="true"/>
      </button>
    </header>

    <nav className="customer-products-tabs" role="tablist" aria-label={t('customerProducts.title')}>
      {sections.map(([key, label]) => <button
        key={key}
        id={`customer-products-tab-${key}`}
        type="button"
        role="tab"
        aria-selected={section === key}
        aria-controls="customer-products-panel"
        className={section === key ? 'active' : ''}
        onClick={() => showSection(key)}
      >{label}</button>)}
    </nav>

    {error && <div className="customer-products-message error" role="alert"><span>{error}</span><button type="button" onClick={() => setRefreshKey((current) => current + 1)}>{t('customerProducts.retry')}</button></div>}
    {notice && <p className="customer-products-message success" role="status">{notice}</p>}

    <div id="customer-products-panel" className="customer-products-panel" role="tabpanel" aria-labelledby={`customer-products-tab-${section}`}>
      {loading && <p className="customer-products-loading" role="status"><LoaderCircle size={18} className="customer-products-spinner" aria-hidden="true"/>{t('customerProducts.loading')}</p>}

      {!loading && dataReady && section === 'overview' && <>
        <div className="customer-products-stats">
          {summaryCards.map(([key, label, Icon]) => <article className={`customer-products-stat ${key}`} key={key}>
            <span className="customer-products-stat-icon"><Icon size={20} aria-hidden="true"/></span>
            <div><p>{label}</p><strong>{stats[key]}</strong></div>
          </article>)}
        </div>
        <div className="customer-products-overview-grid">
          <section className="customer-products-card customer-products-recent">
            <div className="customer-products-card-heading"><div><h2>{t('customerProducts.recent')}</h2><p>{t('customerProducts.activity')}</p></div>
              <button type="button" className="customer-products-text-button" onClick={() => showSection('all')}>{t('customerProducts.viewAll')}</button>
            </div>
            {recentProducts.length ? <div className="customer-products-recent-list">{recentProducts.map((product) => <article key={product.id}>
              <ProductImage src={product.imageUrl} alt={product.name} className="small"/>
              <div><strong>{product.name}</strong><span>{product.category || t('customerProducts.category')}</span></div>
              <ProductStatus status={product.status} t={t}/>
              <time dateTime={product.createdAt}>{formatDate(product.createdAt, language)}</time>
            </article>)}</div> : <div className="customer-products-empty-compact"><Package size={28} aria-hidden="true"/><p>{t('customerProducts.activityEmpty')}</p></div>}
          </section>
          <section className="customer-products-card customer-products-category-summary">
            <div className="customer-products-card-heading"><div><h2>{t('customerProducts.categories')}</h2><p>{categories.length} {t('customerProducts.categories').toLowerCase()}</p></div>
              <button type="button" className="customer-products-text-button" onClick={() => showSection('categories')}>{t('customerProducts.viewAll')}</button>
            </div>
            {categories.length ? <ul>{categories.slice(0, 5).map((category) => <li key={category.id}>
              <span className="customer-products-category-icon"><Tag size={17} aria-hidden="true"/></span>
              <span>{category.name}</span><strong>{category.productCount}</strong>
            </li>)}</ul> : <p className="customer-products-empty-copy">{t('customerProducts.noCategories')}</p>}
          </section>
        </div>
        <section className="customer-products-card customer-products-quick-actions">
          <div className="customer-products-card-heading"><div><h2>{t('customerProducts.quickActions')}</h2></div></div>
          <div><button type="button" className="customer-products-action-card" onClick={() => { clearForm(); showSection('add'); }}>
            <Plus size={20} aria-hidden="true"/><span>{t('customerProducts.addProduct')}</span><ArrowRight size={16} aria-hidden="true"/>
          </button><button type="button" className="customer-products-action-card" onClick={() => showSection('all')}>
            <Package size={20} aria-hidden="true"/><span>{t('customerProducts.allProducts')}</span><ArrowRight size={16} aria-hidden="true"/>
          </button></div>
        </section>
      </>}

      {!loading && dataReady && section === 'all' && <>
        <div className="customer-products-filters">
          <label className="customer-products-search">
            <Search size={17} aria-hidden="true"/>
            <span className="visually-hidden">{t('customerProducts.search')}</span>
            <input value={query} maxLength="120" onChange={(event) => setQuery(event.target.value)} placeholder={t('customerProducts.searchPlaceholder')}/>
          </label>
          <label><span className="visually-hidden">{t('customerProducts.allCategories')}</span>
            <select value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setPage(1); }}>
              <option value="">{t('customerProducts.allCategories')}</option>
              {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
            </select>
          </label>
          <label><span className="visually-hidden">{t('customerProducts.allStatuses')}</span>
            <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}>
              <option value="">{t('customerProducts.allStatuses')}</option>
              {['active', 'inactive', 'pending'].map((status) => <option value={status} key={status}>{t(`customerProducts.${status}`)}</option>)}
            </select>
          </label>
          <label className="customer-products-sort"><ArrowDownWideNarrow size={17} aria-hidden="true"/>
            <span className="visually-hidden">{t('customerProducts.sort')}</span>
            <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}>
              <option value="newest">{t('customerProducts.newest')}</option>
              <option value="oldest">{t('customerProducts.oldest')}</option>
              <option value="name-asc">{t('customerProducts.nameAsc')}</option>
              <option value="name-desc">{t('customerProducts.nameDesc')}</option>
              <option value="price-asc">{t('customerProducts.priceAsc')}</option>
              <option value="price-desc">{t('customerProducts.priceDesc')}</option>
            </select>
          </label>
        </div>
        {products.length ? <div className="customer-products-grid">{products.map((product) => <article className="customer-products-item" key={product.id}>
          <ProductImage src={product.imageUrl} alt={product.name} className="product"/>
          <div className="customer-products-item-body">
            <div className="customer-products-item-title"><h2>{product.name}</h2><ProductStatus status={product.status} t={t}/></div>
            <p className="customer-products-item-description">{product.description}</p>
            <dl><div><dt>{t('customerProducts.category')}</dt><dd>{product.category || '—'}</dd></div>
              <div><dt>{t('customerProducts.price')}</dt><dd>{product.price === null ? '—' : formatPrice(product.price, language)}</dd></div>
              <div><dt>{t('customerProducts.availability')}</dt><dd>{t(`customerProducts.${product.availability}`)}</dd></div>
              <div><dt>{t('customerProducts.created')}</dt><dd>{formatDate(product.createdAt, language)}</dd></div>
            </dl>
            <div className="customer-products-item-actions">
              <button type="button" onClick={() => openProduct(product.id)}><Eye size={16} aria-hidden="true"/>{t('customerProducts.view')}</button>
              <button type="button" onClick={() => editProduct(product.id)}><Pencil size={16} aria-hidden="true"/>{t('customerProducts.edit')}</button>
              <button type="button" disabled={busy} onClick={() => deleteProduct(product)}><Trash2 size={16} aria-hidden="true"/>{t('customerProducts.delete')}</button>
            </div>
          </div>
        </article>)}</div> : <div className="customer-products-empty">
          <Package size={38} aria-hidden="true"/>
          <h2>{hasFilters ? t('customerProducts.noMatches') : t('customerProducts.emptyTitle')}</h2>
          {!hasFilters && <p>{t('customerProducts.emptyDescription')}</p>}
          {hasFilters
            ? <button type="button" className="button secondary" onClick={() => {
              setQuery('');
              setDebouncedQuery('');
              setCategoryFilter('');
              setStatusFilter('');
              setPage(1);
            }}>{t('customerProducts.clearFilters')}</button>
            : <button type="button" className="button" onClick={() => { clearForm(); showSection('add'); }}><Plus size={17} aria-hidden="true"/>{t('customerProducts.addFirst')}</button>}
        </div>}
        {pagination.totalPages > 1 && <nav className="customer-products-pagination" aria-label={t('customerProducts.allProducts')}>
          <button type="button" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ArrowLeft size={16} aria-hidden="true"/>{t('customerProducts.previous')}</button>
          <span>{t('customerProducts.page')} {pagination.page} {t('customerProducts.of')} {pagination.totalPages}</span>
          <button type="button" disabled={page >= pagination.totalPages} onClick={() => setPage((current) => Math.min(pagination.totalPages, current + 1))}>{t('customerProducts.next')}<ArrowRight size={16} aria-hidden="true"/></button>
        </nav>}
      </>}

      {!loading && dataReady && section === 'add' && <section className="customer-products-form-card">
        <form className="customer-products-form" onSubmit={saveProduct}>
          <label>{t('customerProducts.name')}<input required minLength="2" maxLength="180" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}/></label>
          <label>{t('customerProducts.category')}<select required value={form.categoryId} onChange={(event) => setForm((current) => ({ ...current, categoryId: event.target.value }))}>
            <option value="">{t('customerProducts.allCategories')}</option>
            {categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
          </select></label>
          <label className="wide">{t('customerProducts.descriptionLabel')}<textarea required minLength="1" maxLength="10000" rows="5" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>
          <label>{t('customerProducts.price')}<input required type="number" min="0.01" step="0.01" value={form.price} onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}/></label>
          <label>{t('customerProducts.currency')}<input value="ETB" readOnly aria-readonly="true"/></label>
          <label>{t('customerProducts.availability')}<select value={form.availability} onChange={(event) => setForm((current) => ({ ...current, availability: event.target.value }))}>
            <option value="available">{t('customerProducts.available')}</option>
            <option value="unavailable">{t('customerProducts.unavailable')}</option>
          </select></label>
          <label>{t('customerProducts.status')}<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}>
            {['active', 'inactive', 'pending'].map((status) => <option value={status} key={status}>{t(`customerProducts.${status}`)}</option>)}
          </select></label>
          <label className="wide customer-products-image-picker">{t('customerProducts.image')}
            <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseImage}/>
            <span>{t('customerProducts.imageHelp')}</span>
          </label>
          {(imagePreview || form.imageUrl) && <div className="customer-products-form-preview"><ProductImage src={imagePreview || form.imageUrl} alt={form.name || t('customerProducts.image')}/></div>}
          <div className="wide customer-products-form-actions">
            <button type="submit" className="button" disabled={busy || categories.length === 0}>
              {busy && <LoaderCircle size={16} className="customer-products-spinner" aria-hidden="true"/>}
              {busy ? t('customerProducts.saving') : editingId ? t('customerProducts.saveChanges') : t('customerProducts.save')}
            </button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => {
              const hadPendingProduct = Boolean(pendingProductId);
              clearForm();
              setError('');
              setNotice('');
              showSection('all');
              if (hadPendingProduct) setRefreshKey((current) => current + 1);
            }}>{t('customerProducts.cancel')}</button>
          </div>
        </form>
      </section>}

      {!loading && dataReady && section === 'categories' && (categories.length ? <div className="customer-products-categories">
        {categories.map((category) => <article className="customer-products-category-card" key={category.id}>
          <span className="customer-products-category-icon large"><Tag size={23} aria-hidden="true"/></span>
          <div><h2>{category.name}</h2><p>{category.description || ' '}</p>
            <strong>{category.productCount} {t('customerProducts.productCount')}</strong></div>
          <button type="button" aria-label={`${t('customerProducts.allProducts')}: ${category.name}`} onClick={() => {
            setCategoryFilter(String(category.id));
            setPage(1);
            showSection('all');
          }}><ArrowRight size={18} aria-hidden="true"/></button>
        </article>)}
      </div> : <div className="customer-products-empty"><Tag size={36} aria-hidden="true"/><p>{t('customerProducts.noCategories')}</p></div>)}
    </div>

    {selectedProduct && <div className="customer-products-modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setSelectedProduct(null);
    }}>
      <section className="customer-products-modal" role="dialog" aria-modal="true" aria-labelledby="customer-products-modal-title">
        <button type="button" className="customer-products-modal-close" aria-label={t('customerProducts.cancel')} onClick={() => setSelectedProduct(null)}><X size={20} aria-hidden="true"/></button>
        <ProductImage src={selectedProduct.imageUrl} alt={selectedProduct.name} className="detail"/>
        <div><ProductStatus status={selectedProduct.status} t={t}/>
          <h2 id="customer-products-modal-title">{selectedProduct.name}</h2>
          <p>{selectedProduct.description}</p>
          <dl><div><dt>{t('customerProducts.category')}</dt><dd>{selectedProduct.category || '—'}</dd></div>
            <div><dt>{t('customerProducts.price')}</dt><dd>{selectedProduct.price === null ? '—' : formatPrice(selectedProduct.price, language)}</dd></div>
            <div><dt>{t('customerProducts.availability')}</dt><dd>{t(`customerProducts.${selectedProduct.availability}`)}</dd></div>
            <div><dt>{t('customerProducts.created')}</dt><dd>{formatDate(selectedProduct.createdAt, language)}</dd></div>
          </dl>
          <div className="customer-products-item-actions">
            <button type="button" onClick={() => { const id = selectedProduct.id; setSelectedProduct(null); void editProduct(id); }}><Pencil size={16} aria-hidden="true"/>{t('customerProducts.edit')}</button>
            <button type="button" disabled={busy} onClick={() => void deleteProduct(selectedProduct)}><Trash2 size={16} aria-hidden="true"/>{t('customerProducts.delete')}</button>
          </div>
        </div>
      </section>
    </div>}
  </section>;
}
