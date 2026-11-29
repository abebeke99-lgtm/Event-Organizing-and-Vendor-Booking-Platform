import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Eye, Star } from 'lucide-react';
import HomepageImage from './HomepageImage.jsx';
import './posts.css';

export const POST_CATEGORIES = [
  'Announcement',
  'News',
  'Event Highlight',
  'Vendor Spotlight',
  'Tips & Guides',
  'Promotion',
];

function publishedDate(value, style = 'medium') {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: style }).format(parsed);
}

function viewCountLabel(value) {
  return Number.isFinite(value) ? `${new Intl.NumberFormat().format(value)} views` : 'Views unavailable';
}

function PostCard({ post, onOpen, featured = false }) {
  return <article className={`posts-card${featured ? ' posts-card-featured' : ''}`}>
    <button className="posts-card-link" type="button" onClick={() => onOpen(post)} aria-label={`Read ${post.title}`}>
      <HomepageImage className="posts-card-image" src={post.imageUrl} alt={post.title} fallbackLabel="Post image unavailable"/>
      <div className="posts-card-content">
        <div className="posts-card-meta"><span className="posts-category">{post.category}</span><time dateTime={post.publishedAt || undefined}>{publishedDate(post.publishedAt)}</time></div>
        <h3>{post.title}</h3>
        <p>{post.summary || post.description}</p>
        <span className="posts-view-count" title={post.viewCount == null ? 'View tracking requires the posts database migration.' : undefined}><Eye size={14}/>{viewCountLabel(post.viewCount)}</span>
        <span className="posts-read-more">Read more <ArrowRight size={15}/></span>
      </div>
    </button>
  </article>;
}

function PostCollection({ title, posts, loading, error, onOpen }) {
  return <section className="posts-collection" aria-label={title}>
    <h2>{title}</h2>
    {loading && <div className="posts-collection-status" role="status">Loading {title.toLowerCase()}…</div>}
    {!loading && error && <p className="posts-collection-status posts-collection-error" role="alert">{error}</p>}
    {!loading && !error && !posts.length && <p className="posts-collection-status">No posts are available yet.</p>}
    {!loading && !error && posts.length > 0 && <div className="posts-grid">{posts.map((post) => <PostCard key={post.id} post={post} onOpen={onOpen}/>)}</div>}
  </section>;
}

export default function PostsFeed({
  api,
  endpoint = '/public/posts',
  limit = 9,
  compact = false,
  title = 'Featured Updates & Announcements',
  onNavigate,
  showHeading = true,
  showFilters = true,
  homepageSections = false,
  user = null,
}) {
  const [posts, setPosts] = useState([]);
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [homepageCollections, setHomepageCollections] = useState({
    featured: { posts: [], error: '' },
    latest: { posts: [], error: '' },
    recommended: { posts: [], error: '' },
  });
  const [homepageCollectionsLoading, setHomepageCollectionsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError('');
      try {
        const params = new URLSearchParams({ page: '1', limit: String(limit) });
        if (category) params.set('category', category);
        const response = await api(`${endpoint}?${params}`, { signal: controller.signal });
        if (!Array.isArray(response?.data) || !response?.pagination) {
          throw new Error('Updates returned an invalid response. Please try again.');
        }
        setPosts(response.data);
        setTotal(response.pagination.total);
        setPage(1);
      } catch (issue) {
        if (issue.name !== 'AbortError' && !controller.signal.aborted) {
          setError(issue.message || 'Updates could not be loaded.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [api, category, endpoint, limit, reloadKey]);

  useEffect(() => {
    if (!homepageSections || compact) {
      setHomepageCollectionsLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    async function loadHomepageCollections() {
      setHomepageCollectionsLoading(true);
      const queries = {
        featured: { featured: 'true', sort: 'latest' },
        latest: { sort: 'latest' },
        recommended: { sort: 'recommended' },
      };
      const entries = Object.entries(queries);
      const results = await Promise.allSettled(entries.map(async ([key, filters]) => {
        const params = new URLSearchParams({ page: '1', limit: '3', ...filters });
        if (category) params.set('category', category);
        const response = await api(`${endpoint}?${params}`, { signal: controller.signal });
        if (!Array.isArray(response?.data) || !response?.pagination) {
          throw new Error('The posts service returned an invalid response.');
        }
        return [key, response.data];
      }));
      if (controller.signal.aborted) return;
      const next = {
        featured: { posts: [], error: '' },
        latest: { posts: [], error: '' },
        recommended: { posts: [], error: '' },
      };
      results.forEach((result, index) => {
        const key = entries[index][0];
        if (result.status === 'fulfilled') {
          next[key].posts = result.value[1];
        } else if (result.reason?.name !== 'AbortError') {
          next[key].error = result.reason?.message || `Unable to load ${key} posts.`;
        }
      });
      setHomepageCollections(next);
      setHomepageCollectionsLoading(false);
    }
    void loadHomepageCollections();
    return () => controller.abort();
  }, [api, category, compact, endpoint, homepageSections, reloadKey]);

  useEffect(() => {
    const intervalId = window.setInterval(() => setReloadKey((value) => value + 1), 30_000);
    return () => window.clearInterval(intervalId);
  }, []);

  async function loadMore() {
    const nextPage = page + 1;
    setLoadingMore(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(nextPage), limit: String(limit) });
      if (category) params.set('category', category);
      const response = await api(`${endpoint}?${params}`);
      if (!Array.isArray(response?.data) || !response?.pagination) throw new Error('More updates could not be loaded.');
      setPosts((current) => [...current, ...response.data]);
      setTotal(response.pagination.total);
      setPage(nextPage);
    } catch (issue) {
      setError(issue.message || 'More updates could not be loaded.');
    } finally {
      setLoadingMore(false);
    }
  }

  const featured = useMemo(() => posts.filter((post) => post.isFeatured), [posts]);
  const ordinary = useMemo(() => posts.filter((post) => !post.isFeatured), [posts]);
  const sideCards = useMemo(() => {
    const candidates = [...featured.slice(1), ...ordinary];
    return candidates.slice(0, 2);
  }, [featured, ordinary]);
  const topIds = new Set([featured[0]?.id, ...sideCards.map((post) => post.id)].filter(Boolean));
  const regularPosts = posts.filter((post) => !topIds.has(post.id));
  const openPost = (post) => onNavigate?.(`/posts/${post.id}`);
  const navigateToCustomerUpdates = () => onNavigate?.('/customer/dashboard?view=updates');

  return <section id="homepage-featured-updates" className={`posts-feed-section${compact ? ' posts-feed-compact' : ''}`} aria-label={showHeading ? undefined : 'EventHub updates'} aria-labelledby={showHeading ? 'posts-feed-title' : undefined}>
    {showHeading && <header className="posts-feed-heading">
      <div><p className="eyebrow">From EventHub</p><h2 id="posts-feed-title">{title}</h2><p>News, announcements, and event highlights selected by our team.</p></div>
    </header>}
    {homepageSections && !compact && <>
      <div className="posts-homepage-collections">
        {['featured', 'latest', 'recommended'].map((key) => <PostCollection
          key={key}
          title={`${key[0].toUpperCase()}${key.slice(1)} Posts`}
          posts={homepageCollections[key].posts}
          loading={homepageCollectionsLoading}
          error={homepageCollections[key].error}
          onOpen={openPost}
        />)}
      </div>
      <header className="posts-all-heading"><h2>All Posts</h2><p>Browse every published EventHub update.</p></header>
    </>}
    {showFilters && !compact && <nav className="posts-category-tabs" aria-label="Filter updates by category">
      {['', ...POST_CATEGORIES].map((item) => <button key={item || 'all'} type="button" aria-pressed={category === item} className={category === item ? 'active' : ''} onClick={() => setCategory(item)}>{item || 'All'}</button>)}
    </nav>}
    {loading && <div className="posts-skeleton-grid" role="status" aria-label="Loading updates">
      {Array.from({ length: compact ? 3 : 4 }, (_, index) => <div className="posts-skeleton" key={index}><span/><span/><span/></div>)}
    </div>}
    {!loading && error && <div className="homepage-content-state homepage-content-error" role="alert"><p>{error}</p><button className="button secondary small" type="button" onClick={() => setReloadKey((value) => value + 1)}>Try again</button></div>}
    {!loading && !error && !posts.length && <div className="homepage-content-state" role="status"><strong>Nothing featured yet</strong><p>Check back soon for updates and announcements from EventHub.</p></div>}
    {!loading && !error && posts.length > 0 && <>
      {compact
        ? <div className="posts-compact-grid">{posts.slice(0, 3).map((post) => <PostCard key={post.id} post={post} onOpen={openPost}/>)}</div>
        : homepageSections
          ? <div className="posts-grid" aria-label="All published posts">{posts.map((post) => <PostCard key={post.id} post={post} onOpen={openPost}/>)}</div>
        : <>
          {featured.length > 0 && <div className="posts-featured-layout">
            <button type="button" className="posts-hero-card" onClick={() => openPost(featured[0])} aria-label={`Read ${featured[0].title}`}>
              <HomepageImage className="posts-hero-image" src={featured[0].imageUrl} alt={featured[0].title} fallbackLabel="Featured post image unavailable"/>
              <span className="posts-hero-overlay"/>
              <span className="posts-hero-copy"><span className="posts-category">{featured[0].category}</span><span className="posts-hero-title">{featured[0].title}</span><span className="posts-hero-summary">{featured[0].summary || featured[0].description}</span><time dateTime={featured[0].publishedAt || undefined}>{publishedDate(featured[0].publishedAt)}</time></span>
              <span className="posts-featured-mark"><Star size={15} fill="currentColor"/> Featured</span>
            </button>
            {sideCards.length > 0 && <div className="posts-featured-side">{sideCards.map((post) => <PostCard key={post.id} post={post} onOpen={openPost} featured={post.isFeatured}/>)}</div>}
          </div>}
          <div className="posts-grid" aria-label="Latest updates">{regularPosts.map((post) => <PostCard key={post.id} post={post} onOpen={openPost}/>)}</div>
        </>}
      {!compact && posts.length < total && <div className="posts-load-more-wrap"><button type="button" className="button secondary" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more'}</button></div>}
      {error && <p className="posts-inline-error" role="alert">{error}</p>}
    </>}
    {homepageSections && !compact && user?.role === 'customer' && <div className="posts-customer-cta">
      <p>Keep up with EventHub announcements from your customer dashboard.</p>
      <button className="button secondary" type="button" onClick={navigateToCustomerUpdates}>Open Customer Updates</button>
    </div>}
    {homepageSections && !compact && !user && <div className="posts-customer-cta">
      <p>Sign in or create a customer account to keep your EventHub activity in one place.</p>
      <div>
        <button className="button secondary" type="button" onClick={() => onNavigate?.('/login')}>Customer Login</button>
        <button className="button" type="button" onClick={() => onNavigate?.('/register')}>Create Customer Account</button>
      </div>
    </div>}
  </section>;
}

export function PostDetailPage({ api, postId, onNavigate }) {
  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api(`/public/posts/${encodeURIComponent(postId)}`, { signal: controller.signal })
      .then((response) => setPost(response?.data || null))
      .catch((issue) => {
        if (issue.name !== 'AbortError' && !controller.signal.aborted) setError(issue.message || 'This update could not be loaded.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [api, postId]);

  return <article className="posts-detail-page">
    <button className="button secondary small posts-back-button" type="button" onClick={() => onNavigate('/')}><ArrowLeft size={16}/>Back to updates</button>
    {loading && <div className="loading" role="status"><span className="spinner"/>Loading update…</div>}
    {!loading && error && <div className="alert error" role="alert">{error}</div>}
    {!loading && !error && post && <>
      <HomepageImage className="posts-detail-image" src={post.imageUrl} alt={post.title} fallbackLabel="Post image unavailable"/>
      <div className="posts-detail-content"><div className="posts-card-meta"><span className="posts-category">{post.category}</span><time dateTime={post.publishedAt || undefined}>{publishedDate(post.publishedAt, 'long')}</time></div><h1>{post.title}</h1><p>{post.description}</p><p className="posts-view-count" title={post.viewCount == null ? 'View tracking requires the posts database migration.' : undefined}><Eye size={15}/>{viewCountLabel(post.viewCount)}</p></div>
    </>}
    {!loading && !error && !post && <div className="homepage-content-state" role="status"><strong>Update not found</strong><p>This post may no longer be published.</p></div>}
  </article>;
}
