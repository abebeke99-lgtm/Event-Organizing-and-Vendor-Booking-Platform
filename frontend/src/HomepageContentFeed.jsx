import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, MapPin, X } from 'lucide-react';
import HomepageImage from './HomepageImage.jsx';
import './homepageContent.css';

const CONTENT_REFRESH_INTERVAL_MS = 30_000;

function formatContentDate(value, options = {}) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, options).format(date);
}

function getErrorMessage(error) {
  return error?.response?.data?.error || error?.message || 'Homepage content could not be loaded.';
}

export default function HomepageContentFeed({ api, limit = 6, title = 'Featured Updates & Announcements' }) {
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [pagination, setPagination] = useState({ total: 0, totalPages: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const contentController = useRef(null);
  const hasLoadedContent = useRef(false);
  const detailController = useRef(null);
  const closeDetails = useCallback(() => {
    detailController.current?.abort();
    detailController.current = null;
    setDetailLoading(false);
    setSelected(null);
  }, []);

  const loadContent = useCallback(async (signal, { background = false } = {}) => {
    if (!background || !hasLoadedContent.current) setLoading(true);
    setError('');
    let correctingPage = false;
    try {
      const response = await api(`/homepage-content?page=${page}&limit=${limit}`, { signal });
      const data = response?.data;
      const total = response?.pagination?.total;
      const totalPages = response?.pagination?.totalPages;
      if (!Array.isArray(data) || !Number.isInteger(total) || total < data.length
        || !Number.isInteger(totalPages) || totalPages !== Math.ceil(total / limit)) {
        throw new Error('Homepage content returned an invalid response. Please try again.');
      }
      if (data.length === 0 && total > 0) {
        if (totalPages > 0 && page > totalPages) {
          correctingPage = true;
          setLoading(true);
          setPage(totalPages);
          return;
        }
        throw new Error('Homepage content returned an invalid response. Please try again.');
      }
      setItems(data);
      setPagination({ total, totalPages });
      hasLoadedContent.current = true;
    } catch (issue) {
      if (issue.name !== 'AbortError' && !signal.aborted) setError(getErrorMessage(issue));
    } finally {
      if (!signal.aborted && !correctingPage) setLoading(false);
    }
  }, [api, limit, page, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    contentController.current = controller;
    void loadContent(controller.signal);
    return () => {
      controller.abort();
      if (contentController.current === controller) contentController.current = null;
    };
  }, [loadContent]);

  useEffect(() => {
    let controller = null;
    const refreshContent = () => {
      if (document.visibilityState !== 'visible') return;
      contentController.current?.abort();
      controller = new AbortController();
      contentController.current = controller;
      void loadContent(controller.signal, { background: true });
    };
    const intervalId = window.setInterval(refreshContent, CONTENT_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refreshContent);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', refreshContent);
      controller?.abort();
      if (contentController.current === controller) contentController.current = null;
    };
  }, [loadContent]);

  useEffect(() => {
    if (!selected) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeDetails();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [closeDetails, selected]);

  useEffect(() => () => detailController.current?.abort(), []);

  async function openDetails(item) {
    detailController.current?.abort();
    const controller = new AbortController();
    detailController.current = controller;
    setSelected(item);
    setDetailLoading(true);
    setDetailError('');
    try {
      const response = await api(`/homepage-content/${encodeURIComponent(item.id)}`, { signal: controller.signal });
      setSelected(response?.data || item);
    } catch (issue) {
      if (!controller.signal.aborted) setDetailError(getErrorMessage(issue));
    } finally {
      if (detailController.current === controller) {
        detailController.current = null;
        setDetailLoading(false);
      }
    }
  }

  return <section id="homepage-featured-updates" className="homepage-content-section" aria-labelledby="homepage-content-title">
    <header className="homepage-content-heading">
      <div>
        <p className="eyebrow">From EventHub</p>
        <h2 id="homepage-content-title">{title}</h2>
        <p>News, announcements, and event highlights selected by our team.</p>
      </div>
    </header>

    {loading && <div className="homepage-content-grid" role="status" aria-label="Loading featured updates">
      {Array.from({ length: Math.min(limit, 3) }, (_, index) => <div className="homepage-content-skeleton" key={index}><span/><span/><span/></div>)}
    </div>}
    {!loading && error && <div className="homepage-content-state homepage-content-error" role="alert">
      <p>{error}</p><button className="button secondary small" type="button" onClick={() => setReloadKey((value) => value + 1)}>Try again</button>
    </div>}
    {!loading && !error && !items.length && <div className="homepage-content-state" role="status">
      <strong>Nothing featured yet</strong>
      <p>Check back soon for updates and announcements from EventHub.</p>
    </div>}
    {!loading && !error && items.length > 0 && <>
      <div className="homepage-content-grid">
        {items.map((item) => <article className="homepage-content-card" key={item.id}>
          <HomepageImage className="homepage-content-image" src={item.imageUrl} alt={item.title} fallbackLabel="Content image unavailable"/>
          <div className="homepage-content-card-body">
            <div className="homepage-content-meta">
              <span className="homepage-content-category">{item.category.replaceAll('-', ' ')}</span>
              <time dateTime={item.publishedAt || undefined}>{formatContentDate(item.publishedAt, { dateStyle: 'medium' })}</time>
            </div>
            <h3>{item.title}</h3>
            {item.authorName && <span className="homepage-content-author">By {item.authorName}</span>}
            <p>{item.shortDescription}</p>
            {(item.eventDate || item.eventLocation) && <div className="homepage-content-event-meta">
              {item.eventDate && <span><CalendarDays size={15}/>{formatContentDate(item.eventDate, { dateStyle: 'medium' })}</span>}
              {item.eventLocation && <span><MapPin size={15}/>{item.eventLocation}</span>}
            </div>}
            <button className="button secondary small" type="button" onClick={() => void openDetails(item)}>View Details</button>
          </div>
        </article>)}
      </div>
      {pagination.totalPages > 1 && <nav className="homepage-content-pagination" aria-label="Featured updates pages">
        <button className="button secondary small" type="button" disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</button>
        <span>Page {page} of {pagination.totalPages}</span>
        <button className="button secondary small" type="button" disabled={page >= pagination.totalPages} onClick={() => setPage((value) => value + 1)}>Next</button>
      </nav>}
    </>}

    {selected && <div className="homepage-content-overlay" onMouseDown={(event) => event.target === event.currentTarget && closeDetails()}>
      <section className="homepage-content-dialog" role="dialog" aria-modal="true" aria-labelledby="homepage-content-detail-title">
        <button className="homepage-content-close" type="button" aria-label="Close details" onClick={closeDetails}><X size={20}/></button>
        {selected.imageUrl && <HomepageImage className="homepage-content-detail-image" src={selected.imageUrl} alt={selected.title} fallbackLabel="Content image unavailable"/>}
        <div className="homepage-content-detail-body">
          <div className="homepage-content-meta"><span className="homepage-content-category">{selected.category.replaceAll('-', ' ')}</span><time>{formatContentDate(selected.publishedAt, { dateStyle: 'long' })}</time></div>
          <h2 id="homepage-content-detail-title">{selected.title}</h2>
          {selected.authorName && <p className="homepage-content-author">By {selected.authorName}</p>}
          {detailLoading && <p role="status">Loading full details…</p>}
          {detailError && <p className="homepage-content-error" role="alert">{detailError}</p>}
          <p className="homepage-content-full-description">{selected.fullDescription || selected.shortDescription}</p>
          {(selected.eventDate || selected.eventLocation) && <div className="homepage-content-event-meta">
            {selected.eventDate && <span><CalendarDays size={15}/>{formatContentDate(selected.eventDate, { dateStyle: 'long' })}</span>}
            {selected.eventLocation && <span><MapPin size={15}/>{selected.eventLocation}</span>}
          </div>}
        </div>
      </section>
    </div>}
  </section>;
}
