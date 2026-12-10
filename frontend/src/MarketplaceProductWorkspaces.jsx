import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, ImagePlus, Package, Search, ShoppingBag } from 'lucide-react';
import apiClient from './api/axios.js';
import './marketplaceProducts.css';

const money = (value) => new Intl.NumberFormat('en-ET', {
  style: 'currency',
  currency: 'ETB',
  maximumFractionDigits: 2,
}).format(Number(value || 0));

const messageFor = (error) => error?.response?.data?.error || error?.message || 'Something went wrong. Please try again.';
const statusLabel = (value) => String(value || '').replaceAll('_', ' ');
const newKey = () => {
  if (!globalThis.crypto?.randomUUID) throw new Error('Secure request IDs are unavailable in this browser.');
  return globalThis.crypto.randomUUID();
};

function assetUrl(path) {
  const baseUrl = apiClient.defaults.baseURL;
  return path?.startsWith('/api/') && baseUrl && !baseUrl.startsWith('/')
    ? new URL(path, baseUrl).toString()
    : path;
}

function ProductImage({ product, large = false }) {
  const [failed, setFailed] = useState(false);
  const path = product.images?.[0]?.url || product.imageUrl;
  const src = assetUrl(path);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <div className={`market-product-image-empty${large ? ' large' : ''}`}><ImagePlus size={22}/><span>Image unavailable</span></div>;
  return <img className="market-product-image" src={src} alt={product.name || ''} loading="lazy" onError={() => setFailed(true)}/>;
}

function ProductCard({ product, onSelect }) {
  return <article className="market-product-card">
    <button className="market-product-image-button" type="button" onClick={() => onSelect(product)} aria-label={`View ${product.name}`}>
      <ProductImage product={product}/>
    </button>
    <div className="market-product-card-body">
      <div className="market-product-meta"><span>{product.category || 'Product'}</span><span>{Number(product.availableQuantity) > 0 ? 'In stock' : 'Unavailable'}</span></div>
      <h3>{product.name}</h3>
      <p>{[product.brand, product.model, product.vendorName].filter(Boolean).join(' · ')}</p>
      <strong>{product.priceFrom == null ? 'Price on request' : `From ${money(product.priceFrom)}`}</strong>
      <button className="button small" type="button" onClick={() => onSelect(product)}>View details</button>
    </div>
  </article>;
}

export function HomepageProductShelf({ api, onNavigate }) {
  const [products, setProducts] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api('/products?limit=8&sort=newest')
      .then((response) => { if (active) setProducts(Array.isArray(response?.data) ? response.data : []); })
      .catch((issue) => { if (active) setError(messageFor(issue)); });
    return () => { active = false; };
  }, [api]);

  return <section className="market-product-shelf" aria-labelledby="market-product-shelf-title">
    <div className="market-product-shelf-heading">
      <div><p className="eyebrow">PROVIDER MARKETPLACE</p><h2 id="market-product-shelf-title">Products from trusted providers</h2><p>Browse real listings, current prices, and available stock.</p></div>
      <button className="button secondary" type="button" onClick={() => onNavigate('/customer/dashboard?view=product-marketplace')}>Browse products <ArrowUpRight size={16}/></button>
    </div>
    {error && <p className="market-product-error" role="status">{error}</p>}
    {products.length > 0
      ? <div className="market-product-grid">{products.map((product) => <ProductCard
        key={product.id}
        product={product}
        onSelect={(selected) => onNavigate(`/customer/dashboard?view=product-marketplace&productId=${encodeURIComponent(selected.id)}`)}
      />)}</div>
      : !error && <p className="market-product-empty">No published products are available right now.</p>}
  </section>;
}

function ProductDetails({ product, api, onClose, onRequestsChanged }) {
  const variants = product.variants || [];
  const [variantId, setVariantId] = useState(String(variants[0]?.id || ''));
  const [quantity, setQuantity] = useState(1);
  const [expectedPrice, setExpectedPrice] = useState('');
  const [priceInquiry, setPriceInquiry] = useState(false);
  const [message, setMessage] = useState('');
  const [deliveryLocation, setDeliveryLocation] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const requestKey = useRef('');
  const selectedVariant = variants.find((variant) => String(variant.id) === variantId);

  async function submitRequest(event) {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setError('');
    try {
      if (!requestKey.current) requestKey.current = newKey();
      await api('/customer/product-requests', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          variantId: Number(variantId),
          quantity: Number(quantity),
          ...(expectedPrice === '' ? {} : { expectedPrice }),
          priceInquiry,
          message,
          deliveryLocation,
          idempotencyKey: requestKey.current,
        }),
      });
      requestKey.current = '';
      setNotice('Your product request was sent to the provider.');
      onRequestsChanged();
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  return <div className="market-product-modal-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onClose();
  }}>
    <section className="market-product-modal" role="dialog" aria-modal="true" aria-labelledby="market-product-detail-title">
      <button className="market-product-close" type="button" aria-label="Close product details" onClick={onClose}>×</button>
      <div className="market-product-detail-layout">
        <div><ProductImage product={product} large/></div>
        <div className="market-product-detail-copy">
          <p className="eyebrow">{product.category || 'PRODUCT'} · {product.vendorName}</p>
          <h2 id="market-product-detail-title">{product.name}</h2>
          <p>{[product.brand, product.model].filter(Boolean).join(' · ')}</p>
          <p>{product.description || 'Product details are available from the provider.'}</p>
          {product.specifications && Object.keys(product.specifications).length > 0 && <dl className="market-product-specs">
            {Object.entries(product.specifications).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd></div>)}
          </dl>}
          <form className="market-product-request-form" onSubmit={submitRequest}>
            <label>Model / variant
              <select required value={variantId} onChange={(event) => setVariantId(event.target.value)}>
                <option value="">Select a model</option>
                {variants.map((variant) => <option key={variant.id} value={variant.id} disabled={variant.availableQuantity < 1}>
                  {variant.model} · {money(variant.price)} · {variant.availableQuantity} available
                </option>)}
              </select>
            </label>
            {selectedVariant && <div className="market-product-selected-variant">
              <strong>{money(selectedVariant.price)}</strong>
              <span>{selectedVariant.availableQuantity > 0 ? `${selectedVariant.availableQuantity} available` : 'Currently unavailable'}</span>
              {selectedVariant.attributes && Object.keys(selectedVariant.attributes).length > 0 && <small>{Object.entries(selectedVariant.attributes).map(([key, value]) => `${key}: ${value}`).join(' · ')}</small>}
            </div>}
            <label>Quantity<input required type="number" min="1" max={selectedVariant?.availableQuantity || 1} value={quantity} onChange={(event) => setQuantity(event.target.value)}/></label>
            <label>Expected price (optional)<input type="number" min="0" step="0.01" value={expectedPrice} onChange={(event) => setExpectedPrice(event.target.value)}/></label>
            <label className="market-product-checkbox"><input type="checkbox" checked={priceInquiry} onChange={(event) => setPriceInquiry(event.target.checked)}/>I would like the provider to confirm pricing</label>
            <label>Delivery location<textarea required minLength="2" maxLength="500" value={deliveryLocation} onChange={(event) => setDeliveryLocation(event.target.value)}/></label>
            <label>Message to provider<textarea maxLength="2000" value={message} onChange={(event) => setMessage(event.target.value)}/></label>
            {error && <p className="market-product-error" role="alert">{error}</p>}
            {notice && <p className="market-product-success" role="status">{notice}</p>}
            <button className="button" type="submit" disabled={busy || !selectedVariant || selectedVariant.availableQuantity < 1}>
              {busy ? 'Sending request…' : 'Request product'}
            </button>
          </form>
        </div>
      </div>
    </section>
  </div>;
}

export function CustomerProductMarketplace({ api, view = 'product-marketplace', onNavigate }) {
  const [products, setProducts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [records, setRecords] = useState([]);
  const [providers, setProviders] = useState([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [providerByOrder, setProviderByOrder] = useState({});
  const [refundForms, setRefundForms] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);
  const marketplaceView = view === 'products' || view === 'product-marketplace';
  const queryString = useMemo(() => new URLSearchParams({
    ...(query.trim() ? { q: query.trim() } : {}),
    ...(category ? { categoryId: category } : {}),
    ...(minPrice ? { minPrice } : {}),
    ...(maxPrice ? { maxPrice } : {}),
    page: String(page),
    limit: '12',
  }).toString(), [category, maxPrice, minPrice, page, query]);
  const loadRecords = useCallback(async () => {
    const endpoint = {
      'product-requests': '/customer/product-requests',
      'product-orders': '/customer/product-orders',
      'product-payments': '/customer/product-payments',
    }[view];
    if (!endpoint) return;
    setLoading(true);
    setError('');
    try {
      const [result, providerResult] = await Promise.all([
        api(endpoint),
        view === 'product-orders' ? api('/customer/payment-providers') : Promise.resolve({ data: [] }),
      ]);
      setRecords(Array.isArray(result?.data) ? result.data : []);
      setProviders(Array.isArray(providerResult?.data) ? providerResult.data : []);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setLoading(false);
    }
  }, [api, view]);

  useEffect(() => {
    if (!marketplaceView) return undefined;
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api(`/platform/products?${queryString}`, { signal: controller.signal })
      .then((result) => {
        if (!active) return;
        setProducts(Array.isArray(result?.data) ? result.data : []);
        setPagination(result?.pagination || { total: 0, totalPages: 0 });
      })
      .catch((issue) => { if (active && issue?.name !== 'AbortError') setError(messageFor(issue)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [api, marketplaceView, queryString, refreshKey]);

  useEffect(() => {
    if (marketplaceView) return;
    void loadRecords();
  }, [loadRecords, marketplaceView, refreshKey]);

  useEffect(() => {
    const productId = new URLSearchParams(window.location.search).get('productId');
    if (!marketplaceView || !productId) return undefined;
    let active = true;
    api(`/platform/products/${encodeURIComponent(productId)}`)
      .then((result) => { if (active && result?.data) setSelected(result.data); })
      .catch((issue) => { if (active) setError(messageFor(issue)); });
    return () => { active = false; };
  }, [api, marketplaceView]);

  async function openProduct(product) {
    setError('');
    try {
      const result = await api(`/platform/products/${encodeURIComponent(product.id)}`);
      if (!result?.data) throw new Error('Product details were not returned.');
      setSelected(result.data);
      const params = new URLSearchParams(window.location.search);
      params.set('view', 'product-marketplace');
      params.set('productId', String(product.id));
      window.history.replaceState(window.history.state, '', `${window.location.pathname}?${params}`);
    } catch (issue) {
      setError(messageFor(issue));
    }
  }

  async function decideQuote(quoteId, status) {
    setBusyId(`quote-${quoteId}`);
    setError('');
    setNotice('');
    try {
      await api(`/customer/product-quotations/${quoteId}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setNotice(status === 'accepted' ? 'Quotation accepted. Your order is ready for payment.' : 'Quotation declined.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusyId('');
    }
  }

  async function cancelOrder(orderId) {
    setBusyId(`order-${orderId}`);
    setError('');
    try {
      await api(`/customer/product-orders/${orderId}/cancel`, { method: 'POST' });
      setNotice('Order cancelled and reserved stock released.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusyId('');
    }
  }

  async function startPayment(order) {
    const provider = providerByOrder[order.id] || providers[0]?.id;
    if (!provider) {
      setError('No verified payment provider is currently configured.');
      return;
    }
    setBusyId(`pay-${order.id}`);
    setError('');
    try {
      const result = await api(`/customer/product-orders/${order.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ provider, idempotencyKey: newKey() }),
      });
      if (result?.data?.checkoutUrl) window.location.assign(result.data.checkoutUrl);
      else {
        setNotice('Payment is pending provider verification. Check the order payment status before retrying.');
        setRefreshKey((value) => value + 1);
      }
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusyId('');
    }
  }

  async function verifyPayment(paymentId) {
    setBusyId(`verify-${paymentId}`);
    setError('');
    try {
      await api(`/customer/product-payments/${paymentId}/verify`, { method: 'POST' });
      setNotice('Payment status refreshed from the configured provider.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusyId('');
    }
  }

  async function requestRefund(payment) {
    const form = refundForms[payment.id] || {};
    setBusyId(`refund-${payment.id}`);
    setError('');
    try {
      await api(`/customer/product-payments/${payment.id}/refunds`, {
        method: 'POST',
        body: JSON.stringify({
          amount: form.amount || String(payment.amount),
          reason: form.reason || '',
          idempotencyKey: form.idempotencyKey || newKey(),
        }),
      });
      setNotice('Refund request submitted for review.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusyId('');
    }
  }

  const categories = [...new Set(products.map((product) => product.category).filter(Boolean))];
  const heading = {
    products: ['MARKETPLACE', 'Products', 'Browse approved provider products, compare models, and send a purchase request.'],
    'product-marketplace': ['MARKETPLACE', 'Products', 'Browse approved provider products, compare models, and send a purchase request.'],
    'product-requests': ['YOUR MARKETPLACE', 'My product requests', 'Track provider responses and review quotations for your requests.'],
    'product-orders': ['YOUR MARKETPLACE', 'Product orders', 'Pay for accepted quotations and track fulfillment.'],
    'product-payments': ['YOUR MARKETPLACE', 'Product payment history', 'Review verified product transactions and request refunds.'],
  }[view] || ['MARKETPLACE', 'Products', 'Browse available products.'];

  return <section className="market-product-workspace">
    <header className="market-product-workspace-heading"><p className="eyebrow">{heading[0]}</p><h1>{heading[1]}</h1><p>{heading[2]}</p></header>
    {error && <p className="market-product-error" role="alert">{error}</p>}
    {notice && <p className="market-product-success" role="status">{notice}</p>}
    {marketplaceView && <>
      <form className="market-product-filters" onSubmit={(event) => { event.preventDefault(); setPage(1); }}>
        <label><Search size={16}/><span className="visually-hidden">Search products</span><input value={query} maxLength="120" onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search products or providers"/></label>
        <label>Category<select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}><option value="">All categories</option>{categories.map((name) => <option key={name}>{name}</option>)}</select></label>
        <label>Min price<input type="number" min="0" step="0.01" value={minPrice} onChange={(event) => { setMinPrice(event.target.value); setPage(1); }}/></label>
        <label>Max price<input type="number" min="0" step="0.01" value={maxPrice} onChange={(event) => { setMaxPrice(event.target.value); setPage(1); }}/></label>
      </form>
      {loading ? <p role="status">Loading products…</p> : products.length
        ? <div className="market-product-grid">{products.map((product) => <ProductCard key={product.id} product={product} onSelect={openProduct}/>)}</div>
        : <p className="market-product-empty">No published products match these filters.</p>}
      {pagination.totalPages > 1 && <nav className="market-product-pagination" aria-label="Product pages">
        <button className="button secondary small" type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
        <span>Page {page} of {pagination.totalPages}</span>
        <button className="button secondary small" type="button" disabled={page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button>
      </nav>}
    </>}
    {view === 'product-requests' && <div className="market-product-record-list">
      {loading ? <p role="status">Loading requests…</p> : records.map((request) => <article className="market-product-record" key={request.id}>
        <div><span className={`market-product-status ${request.status}`}>{statusLabel(request.status)}</span><h2>{request.product_name} · {request.variant_model}</h2><p>{request.quantity} requested · {request.vendor_name}</p><p>{request.customer_message || 'No message provided.'}</p></div>
        {request.latest_quote_id && <div className="market-product-quote">
          <strong>Quotation #{request.latest_quote_id} · {money(request.latest_quote_total)}</strong>
          <p>Unit {money(request.latest_quote_unit_price)} × {request.quantity} · delivery {money(request.latest_quote_delivery_fee)}</p>
          {request.latest_quote_message && <p>{request.latest_quote_message}</p>}
          <small>Expires {new Date(request.latest_quote_expires_at).toLocaleString()}</small>
          {request.latest_quote_status === 'sent' && <div className="market-product-actions">
            <button className="button small" type="button" disabled={busyId === `quote-${request.latest_quote_id}`} onClick={() => decideQuote(request.latest_quote_id, 'accepted')}>Accept quotation</button>
            <button className="button secondary small" type="button" disabled={busyId === `quote-${request.latest_quote_id}`} onClick={() => decideQuote(request.latest_quote_id, 'declined')}>Decline</button>
          </div>}
        </div>}
      </article>)}
      {!loading && !records.length && <p className="market-product-empty">You have not sent a product request yet.</p>}
    </div>}
    {view === 'product-orders' && <div className="market-product-record-list">
      {loading ? <p role="status">Loading orders…</p> : records.map((order) => <article className="market-product-record" key={order.id}>
        <div><span className={`market-product-status ${order.status}`}>{statusLabel(order.status)}</span><h2>Order #{order.id} · {order.product_name_snapshot} ({order.variant_model_snapshot})</h2><p>{order.quantity} × {money(order.unit_price)} · total {money(order.total_amount)}</p><p>{order.vendor_name} · delivery to {order.delivery_location}</p>{order.delivery_message && <p>{order.delivery_message}</p>}</div>
        <div className="market-product-actions">
          {order.status === 'awaiting_payment' && !order.payment_status && <>
            <label>Payment provider<select value={providerByOrder[order.id] || providers[0]?.id || ''} onChange={(event) => setProviderByOrder((current) => ({ ...current, [order.id]: event.target.value }))}>
              <option value="">Select configured provider</option>{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
            </select></label>
            <button className="button small" type="button" disabled={busyId === `pay-${order.id}` || !providers.length} onClick={() => startPayment(order)}>Continue to payment</button>
            <button className="button secondary small" type="button" disabled={busyId === `order-${order.id}`} onClick={() => cancelOrder(order.id)}>Cancel order</button>
          </>}
          {order.payment_status && <span>Payment: {statusLabel(order.payment_status)}</span>}
          {order.status === 'dispatched' && <span>Delivery reference: {order.delivery_reference || 'Not provided'}</span>}
        </div>
      </article>)}
      {!loading && !records.length && <p className="market-product-empty">No product orders yet.</p>}
    </div>}
    {view === 'product-payments' && <div className="market-product-record-list">
      {loading ? <p role="status">Loading payments…</p> : records.map((payment) => <article className="market-product-record" key={payment.id}>
        <div><span className={`market-product-status ${payment.status}`}>{statusLabel(payment.status)}</span><h2>{payment.product_name_snapshot} · {money(payment.amount)}</h2><p>{payment.vendor_name} · {payment.provider || 'Provider'} · {payment.provider_reference}</p><p>Order #{payment.order_id} · {new Date(payment.created_at).toLocaleString()}</p></div>
        <div className="market-product-actions">
          {['pending', 'authorized', 'processing'].includes(payment.status) && <button className="button secondary small" type="button" disabled={busyId === `verify-${payment.id}`} onClick={() => verifyPayment(payment.id)}>Verify status</button>}
          {['paid', 'partially_refunded'].includes(payment.status) && <form className="market-product-refund-form" onSubmit={(event) => { event.preventDefault(); requestRefund(payment); }}>
            <label>Refund amount<input required type="number" min="0.01" max={payment.amount} step="0.01" value={refundForms[payment.id]?.amount ?? payment.amount} onChange={(event) => setRefundForms((current) => ({ ...current, [payment.id]: { ...current[payment.id], amount: event.target.value } }))}/></label>
            <label>Reason<input required minLength="5" maxLength="1000" value={refundForms[payment.id]?.reason || ''} onChange={(event) => setRefundForms((current) => ({ ...current, [payment.id]: { ...current[payment.id], reason: event.target.value } }))}/></label>
            <button className="button secondary small" type="submit" disabled={busyId === `refund-${payment.id}`}>Request refund</button>
          </form>}
        </div>
      </article>)}
      {!loading && !records.length && <p className="market-product-empty">No product payments recorded.</p>}
    </div>}
    {selected && marketplaceView && <ProductDetails
      key={selected.id}
      product={selected}
      api={api}
      onClose={() => {
        setSelected(null);
        const params = new URLSearchParams(window.location.search);
        params.delete('productId');
        const query = params.toString();
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      }}
      onRequestsChanged={() => {
        if (onNavigate) onNavigate('product-requests');
      }}
    />}
  </section>;
}

const initialProduct = { name: '', brand: '', model: '', categoryId: '', description: '', specifications: '{}' };
const initialVariant = { model: '', sku: '', price: '', stockQuantity: '0', attributes: '{}' };

export function ProviderProductMarketplace({ api, view = 'products' }) {
  const [products, setProducts] = useState([]);
  const [records, setRecords] = useState([]);
  const [categories, setCategories] = useState([]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(initialProduct);
  const [variantForm, setVariantForm] = useState(initialVariant);
  const [variantProductId, setVariantProductId] = useState('');
  const [images, setImages] = useState([]);
  const [quotes, setQuotes] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const fileInput = useRef(null);
  const productView = view === 'products';
  const endpoint = view === 'product-requests' ? '/vendor/product-requests'
    : view === 'product-orders' ? '/vendor/product-orders' : '/vendor/product-payments';

  useEffect(() => {
    let active = true;
    const load = async () => {
      setBusy(true);
      setError('');
      try {
        if (productView) {
          const [productResult, categoryResult] = await Promise.all([
            api('/vendor/products'),
            api('/vendor/categories'),
          ]);
          if (!active) return;
          setProducts(Array.isArray(productResult?.data) ? productResult.data : []);
          const categoryRows = categoryResult?.data || categoryResult?.categories || [];
          setCategories(Array.isArray(categoryRows) ? categoryRows : []);
        } else {
          const result = await api(endpoint);
          if (!active) return;
          setRecords(Array.isArray(result?.data) ? result.data : []);
        }
      } catch (issue) {
        if (active) setError(messageFor(issue));
      } finally {
        if (active) setBusy(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [api, endpoint, productView, refreshKey]);

  async function uploadImages(productId) {
    for (const file of images) {
      const path = `/vendor/media?${new URLSearchParams({
        type: 'product',
        productId: String(productId),
        filename: file.name,
      })}`;
      await api(path, { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
    }
    setImages([]);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function saveProduct(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const specifications = JSON.parse(form.specifications || '{}');
      if (!specifications || Array.isArray(specifications) || typeof specifications !== 'object') {
        throw new Error('Specifications must be a JSON object.');
      }
      const body = {
        name: form.name,
        brand: form.brand,
        model: form.model,
        categoryId: form.categoryId || null,
        description: form.description,
        specifications,
      };
      const result = editing
        ? await api(`/vendor/products/${editing}`, { method: 'PATCH', body: JSON.stringify(body) })
        : await api('/vendor/products', { method: 'POST', body: JSON.stringify(body) });
      const productId = editing || result?.data?.id;
      if (!productId) throw new Error('The server did not return the product ID.');
      if (images.length) await uploadImages(productId);
      setEditing(null);
      setForm(initialProduct);
      setNotice('Product details saved. The listing may require approval before publication.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function addVariant(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const attributes = JSON.parse(variantForm.attributes || '{}');
      if (!attributes || Array.isArray(attributes) || typeof attributes !== 'object') {
        throw new Error('Variant attributes must be a JSON object.');
      }
      await api(`/vendor/products/${variantProductId}/variants`, {
        method: 'POST',
        body: JSON.stringify({
          ...variantForm,
          stockQuantity: Number(variantForm.stockQuantity),
          attributes,
        }),
      });
      setVariantForm(initialVariant);
      setNotice('Variant saved. Product approval is pending because listing details changed.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function changeProductStatus(product, status) {
    setBusy(true);
    setError('');
    try {
      await api(`/vendor/products/${product.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`Product status set to ${statusLabel(status)}.`);
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function deleteProduct(product) {
    if (!window.confirm(`Archive "${product.name}"? Existing customer and order history will be preserved.`)) return;
    setBusy(true);
    setError('');
    try {
      await api(`/vendor/products/${product.id}`, { method: 'DELETE' });
      setNotice('Product archived.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function updateRequest(request, status) {
    setBusy(true);
    setError('');
    try {
      const reason = status === 'rejected' ? window.prompt('Reason for declining this request') || '' : '';
      await api(`/vendor/product-requests/${request.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason }),
      });
      setNotice(status === 'rejected' ? 'Request declined.' : 'Availability confirmed.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function sendQuote(request) {
    const formValue = quotes[request.id] || {};
    setBusy(true);
    setError('');
    try {
      await api(`/vendor/product-requests/${request.id}/quotations`, {
        method: 'POST',
        body: JSON.stringify({
          unitPrice: formValue.unitPrice || String(request.expected_price || ''),
          deliveryFee: formValue.deliveryFee || '0',
          expiresAt: formValue.expiresAt || new Date(Date.now() + 7 * 86400000).toISOString(),
          message: formValue.message || '',
          additionalFees: [],
        }),
      });
      setNotice('Quotation sent to the customer.');
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  async function updateOrder(order) {
    const next = {
      confirmed: 'preparing',
      preparing: 'dispatched',
      dispatched: 'delivered',
      delivered: 'completed',
    }[order.status];
    if (!next) return;
    const deliveryReference = ['dispatched', 'delivered'].includes(next)
      ? window.prompt('Delivery reference (optional)', order.delivery_reference || '') || ''
      : '';
    setBusy(true);
    setError('');
    try {
      await api(`/vendor/product-orders/${order.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next, deliveryReference }),
      });
      setNotice(`Order updated to ${statusLabel(next)}.`);
      setRefreshKey((value) => value + 1);
    } catch (issue) {
      setError(messageFor(issue));
    } finally {
      setBusy(false);
    }
  }

  const title = productView ? 'Products and variants'
    : view === 'product-requests' ? 'Incoming product requests'
      : view === 'product-orders' ? 'Product orders and fulfillment' : 'Product payment transactions';

  return <section className="market-product-workspace provider-market-products">
    <header className="market-product-workspace-heading"><p className="eyebrow">PROVIDER MARKETPLACE</p><h1>{title}</h1><p>Manage your own product listings and customer transactions.</p></header>
    {error && <p className="market-product-error" role="alert">{error}</p>}
    {notice && <p className="market-product-success" role="status">{notice}</p>}
    {productView && <>
      <form className="market-provider-product-form" onSubmit={saveProduct}>
        <h2>{editing ? 'Edit product' : 'Create a product'}</h2>
        <label>Product name<input required minLength="2" maxLength="180" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}/></label>
        <label>Brand<input maxLength="120" value={form.brand} onChange={(event) => setForm((current) => ({ ...current, brand: event.target.value }))}/></label>
        <label>General model<input maxLength="120" value={form.model} onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}/></label>
        <label>Category<select value={form.categoryId} onChange={(event) => setForm((current) => ({ ...current, categoryId: event.target.value }))}><option value="">No category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name || category.service_menu_name}</option>)}</select></label>
        <label className="wide">Description<textarea maxLength="10000" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))}/></label>
        <label className="wide">Specifications (JSON object)<textarea rows="3" value={form.specifications} onChange={(event) => setForm((current) => ({ ...current, specifications: event.target.value }))}/></label>
        <label className="wide">Product images (JPEG, PNG, or WebP)<input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setImages(Array.from(event.target.files || []))}/></label>
        {images.length > 0 && <p className="wide">{images.length} image(s) selected. Images upload after the product is saved.</p>}
        <div className="wide market-product-actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create product'}</button>{editing && <button type="button" className="button secondary" onClick={() => { setEditing(null); setForm(initialProduct); setImages([]); }}>Cancel</button>}</div>
      </form>
      {busy && !products.length ? <p role="status">Loading products…</p> : <div className="market-product-record-list">{products.map((product) => <article className="market-product-record" key={product.id}>
        <div><ProductImage product={product}/><span className={`market-product-status ${product.approvalStatus}`}>{statusLabel(product.approvalStatus)}</span><h2>{product.name}</h2><p>{product.brand} {product.model} · {product.variants.length} variant(s) · {product.availableQuantity} available</p><small>{statusLabel(product.status)} · {product.priceFrom == null ? 'No variant prices' : `from ${money(product.priceFrom)}`}{product.rejectionReason ? ` · ${product.rejectionReason}` : ''}</small>
          <div className="market-product-actions">
            <button className="button secondary small" type="button" onClick={() => { setEditing(product.id); setForm({ name: product.name, brand: product.brand, model: product.model, categoryId: product.categoryId || '', description: product.description, specifications: JSON.stringify(product.specifications || {}, null, 2) }); }}>Edit</button>
            <button className="button secondary small" type="button" disabled={busy} onClick={() => changeProductStatus(product, product.status === 'published' ? 'draft' : 'published')}>{product.status === 'published' ? 'Unpublish' : 'Publish'}</button>
            <button className="button danger small" type="button" disabled={busy} onClick={() => deleteProduct(product)}>Archive</button>
          </div>
          <details className="market-product-variants"><summary>Manage variants</summary>
            {product.variants.map((variant) => <div className="market-product-variant-row" key={variant.id}><span><strong>{variant.model}</strong><small>{variant.sku} · {variant.attributes ? JSON.stringify(variant.attributes) : ''}</small></span><span>{money(variant.price)} · {variant.stockQuantity} stock · {variant.reservedQuantity} reserved</span><span>{statusLabel(variant.availabilityStatus)}</span></div>)}
            {product.variants.length === 0 && <p>No variants added.</p>}
            <form className="market-product-variant-form" onSubmit={addVariant}>
              <input aria-label="Variant model" required placeholder="Model" value={variantProductId === String(product.id) ? variantForm.model : ''} onFocus={() => setVariantProductId(String(product.id))} onChange={(event) => setVariantForm((current) => ({ ...current, model: event.target.value }))}/>
              <input aria-label="SKU" required placeholder="SKU" value={variantProductId === String(product.id) ? variantForm.sku : ''} onFocus={() => setVariantProductId(String(product.id))} onChange={(event) => setVariantForm((current) => ({ ...current, sku: event.target.value }))}/>
              <input aria-label="Variant price" required type="number" min="0.01" step="0.01" placeholder="ETB price" value={variantProductId === String(product.id) ? variantForm.price : ''} onFocus={() => setVariantProductId(String(product.id))} onChange={(event) => setVariantForm((current) => ({ ...current, price: event.target.value }))}/>
              <input aria-label="Available quantity" required type="number" min="0" step="1" placeholder="Stock" value={variantProductId === String(product.id) ? variantForm.stockQuantity : ''} onFocus={() => setVariantProductId(String(product.id))} onChange={(event) => setVariantForm((current) => ({ ...current, stockQuantity: event.target.value }))}/>
              <input aria-label="Variant attributes JSON" placeholder='{"RAM":"8GB"}' value={variantProductId === String(product.id) ? variantForm.attributes : ''} onFocus={() => setVariantProductId(String(product.id))} onChange={(event) => setVariantForm((current) => ({ ...current, attributes: event.target.value }))}/>
              <button className="button secondary small" type="submit" disabled={busy} onClick={() => setVariantProductId(String(product.id))}>Add variant</button>
            </form>
          </details>
        </div>
      </article>)}
      {!busy && !products.length && <p className="market-product-empty">No products created yet.</p>}</div>}
    </>}
    {view === 'product-requests' && <div className="market-product-record-list">{records.map((request) => <article className="market-product-record" key={request.id}>
      <div><span className={`market-product-status ${request.status}`}>{statusLabel(request.status)}</span><h2>{request.product_name} · {request.variant_model}</h2><p>{request.quantity} requested by {request.customer_name}</p><p>{request.delivery_location}</p><p>{request.customer_message || 'No message provided.'}</p>{request.price_inquiry && <small>Customer requested pricing information.</small>}</div>
      <div className="market-product-actions">
        {['open', 'quoted'].includes(request.status) && <button className="button secondary small" type="button" disabled={busy} onClick={() => updateRequest(request, 'availability_confirmed')}>Confirm availability</button>}
        {!['accepted', 'cancelled', 'fulfilled', 'rejected'].includes(request.status) && <button className="button danger small" type="button" disabled={busy} onClick={() => updateRequest(request, 'rejected')}>Decline</button>}
        {['availability_confirmed', 'quoted'].includes(request.status) && <form className="market-product-quote-form" onSubmit={(event) => { event.preventDefault(); sendQuote(request); }}>
          <label>Unit price<input required type="number" min="0.01" step="0.01" value={quotes[request.id]?.unitPrice ?? request.expected_price ?? ''} onChange={(event) => setQuotes((current) => ({ ...current, [request.id]: { ...current[request.id], unitPrice: event.target.value } }))}/></label>
          <label>Delivery fee<input required type="number" min="0" step="0.01" value={quotes[request.id]?.deliveryFee ?? '0'} onChange={(event) => setQuotes((current) => ({ ...current, [request.id]: { ...current[request.id], deliveryFee: event.target.value } }))}/></label>
          <label>Message<input maxLength="2000" value={quotes[request.id]?.message || ''} onChange={(event) => setQuotes((current) => ({ ...current, [request.id]: { ...current[request.id], message: event.target.value } }))}/></label>
          <button className="button small" disabled={busy}>Send quotation</button>
        </form>}
        {request.latest_quote_total && <p>Latest quote: {money(request.latest_quote_total)} · {statusLabel(request.latest_quote_status)}</p>}
      </div>
    </article>)}
    {!busy && !records.length && <p className="market-product-empty">No customer product requests yet.</p>}</div>}
    {view === 'product-orders' && <div className="market-product-record-list">{records.map((order) => <article className="market-product-record" key={order.id}>
      <div><span className={`market-product-status ${order.status}`}>{statusLabel(order.status)}</span><h2>Order #{order.id} · {order.product_name_snapshot} ({order.variant_model_snapshot})</h2><p>{order.quantity} × {money(order.unit_price)} · total {money(order.total_amount)}</p><p>{order.customer_name} · {order.delivery_location}</p><p>Payment: {statusLabel(order.payment_status)}</p></div>
      <div className="market-product-actions">
        {order.status === 'confirmed' && <button className="button small" disabled={busy} type="button" onClick={() => updateOrder(order)}>Prepare order</button>}
        {order.status === 'preparing' && <button className="button small" disabled={busy} type="button" onClick={() => updateOrder(order)}>Dispatch order</button>}
        {order.status === 'dispatched' && <button className="button small" disabled={busy} type="button" onClick={() => updateOrder(order)}>Mark delivered</button>}
        {order.status === 'delivered' && <button className="button secondary small" disabled={busy} type="button" onClick={() => updateOrder(order)}>Complete order</button>}
      </div>
    </article>)}
    {!busy && !records.length && <p className="market-product-empty">No product orders yet.</p>}</div>}
    {view === 'product-payments' && <div className="market-product-record-list">{records.map((payment) => <article className="market-product-record" key={payment.id}>
      <div><span className={`market-product-status ${payment.status}`}>{statusLabel(payment.status)}</span><h2>{payment.product_name_snapshot} · {money(payment.amount)}</h2><p>Order #{payment.order_id} · {payment.customer_name}</p><p>{payment.provider} · {payment.provider_reference} · {new Date(payment.created_at).toLocaleString()}</p></div>
    </article>)}
    {!busy && !records.length && <p className="market-product-empty">No product transactions recorded.</p>}</div>}
  </section>;
}
