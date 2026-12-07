import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Check,
  Clock3,
  Heart,
  MapPin,
  MessageCircle,
  Search,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { discoverFavoritePath } from './customerDiscoverUtils.js';
import {
  getEngagementUnreadCount,
  groupEngagementNotifications,
  parseReviewPhotoUrls,
} from './customerEngagementUtils.js';
import './customerEngagement.css';

const TABS = [
  ['favorites', 'Favorites', Heart],
  ['reviews', 'Reviews', Star],
  ['messages', 'Messages', MessageCircle],
  ['notifications', 'Notifications', Bell],
];

function messageFrom(error) {
  return error?.response?.data?.error || error?.message || 'Something went wrong. Please try again.';
}

function formatDate(value, options = { month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, options);
}

function formatTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function Avatar({ name, imageUrl, className = '' }) {
  return <span className={`engagement-avatar ${className}`}>
    {imageUrl ? <img src={imageUrl} alt="" loading="lazy"/> : (name || 'E').trim().slice(0, 1).toUpperCase()}
  </span>;
}

function EngagementSkeleton({ variant }) {
  return <div className={`engagement-skeleton engagement-skeleton-${variant}`} role="status" aria-label="Loading engagement">
    {Array.from({ length: variant === 'messages' ? 5 : 4 }, (_, index) => <span key={index}/>)}
  </div>;
}

export default function CustomerEngagement({ activeTab, api, user, onNavigate, onCountsChange }) {
  const [favorites, setFavorites] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [eligibleBookings, setEligibleBookings] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notificationUnreadTotal, setNotificationUnreadTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState('');
  const [selectedConversationId, setSelectedConversationId] = useState(null);
  const [thread, setThread] = useState([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [messageText, setMessageText] = useState('');
  const [conversationSearch, setConversationSearch] = useState('');
  const [notificationType, setNotificationType] = useState('all');
  const [reviewBookingId, setReviewBookingId] = useState('');
  const [editingReview, setEditingReview] = useState(null);
  const [reviewForm, setReviewForm] = useState({ rating: 5, comment: '', photos: '' });
  const [bookingItem, setBookingItem] = useState(null);
  const [bookingEvents, setBookingEvents] = useState([]);
  const [bookingEventId, setBookingEventId] = useState('');
  const [bookingError, setBookingError] = useState('');
  const [bookingBusy, setBookingBusy] = useState(false);

  const heroImage = favorites.find((item) => item.imageUrl)?.imageUrl;
  const unreadMessages = conversations.reduce((total, item) => total + Number(item.unreadCount || 0), 0);
  const unreadNotifications = notificationUnreadTotal ?? getEngagementUnreadCount(notifications);
  const filteredConversations = useMemo(() => {
    const query = conversationSearch.trim().toLocaleLowerCase();
    if (!query) return conversations;
    return conversations.filter((item) => [
      item.vendorName,
      item.eventTitle,
      item.serviceTitle,
      item.lastMessage,
    ].some((value) => String(value || '').toLocaleLowerCase().includes(query)));
  }, [conversationSearch, conversations]);
  const filteredNotifications = useMemo(() => notifications.filter((item) => (
    notificationType === 'all' || item.type === notificationType
  )), [notificationType, notifications]);
  const notificationGroups = useMemo(
    () => groupEngagementNotifications(filteredNotifications),
    [filteredNotifications],
  );
  const photoUrls = useMemo(
    () => parseReviewPhotoUrls(reviewForm.photos).filter((url) => /^https:\/\//i.test(url)),
    [reviewForm.photos],
  );
  const noticeTimer = useRef(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const endpoints = [
      ['favorites', '/customer/favorites'],
      ['reviews', '/customer/reviews'],
      ['conversations', '/customer/conversations'],
      ['notifications', '/customer/notifications'],
    ];
    setLoading(true);
    setErrors({});
    Promise.allSettled(endpoints.map(([, path]) => api(path, { signal: controller.signal })))
      .then((results) => {
        if (!active) return;
        const nextErrors = {};
        results.forEach((result, index) => {
          const [key] = endpoints[index];
          if (result.status === 'rejected') {
            if (result.reason?.name !== 'AbortError') nextErrors[key] = messageFrom(result.reason);
            return;
          }
          const response = result.value;
          if (!Array.isArray(response?.data)) {
            nextErrors[key] = 'The server returned an invalid response.';
            return;
          }
          if (key === 'favorites') setFavorites(response.data);
          if (key === 'reviews') {
            setReviews(response.data);
            setEligibleBookings(Array.isArray(response.eligibleBookings) ? response.eligibleBookings : []);
          }
          if (key === 'conversations') setConversations(response.data);
          if (key === 'notifications') {
            setNotifications(response.data);
            setNotificationUnreadTotal(Number.isFinite(response.unreadCount)
              ? Math.max(0, response.unreadCount)
              : getEngagementUnreadCount(response.data));
          }
        });
        setErrors(nextErrors);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [api, refreshKey, user?.id]);

  useEffect(() => {
    onCountsChange?.({ messages: unreadMessages, notifications: unreadNotifications });
  }, [onCountsChange, unreadMessages, unreadNotifications]);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);

  useEffect(() => {
    if (eligibleBookings.length && !reviewBookingId && !editingReview) {
      setReviewBookingId(String(eligibleBookings[0].id));
    }
  }, [editingReview, eligibleBookings, reviewBookingId]);

  useEffect(() => {
    if (!conversations.length) {
      setSelectedConversationId(null);
      setThread([]);
      return;
    }
    if (!conversations.some((item) => String(item.id) === String(selectedConversationId))) {
      setSelectedConversationId(conversations[0].id);
    }
  }, [conversations, selectedConversationId]);

  useEffect(() => {
    if (activeTab !== 'messages' || !selectedConversationId) {
      setThread([]);
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    setThreadLoading(true);
    setThreadError('');
    api(`/customer/conversations/${selectedConversationId}/messages`, { signal: controller.signal })
      .then((response) => {
        if (!Array.isArray(response?.data)) throw new Error('Messages could not be loaded.');
        if (active) {
          setThread(response.data);
          setConversations((items) => items.map((item) => (
            String(item.id) === String(selectedConversationId) ? { ...item, unreadCount: 0 } : item
          )));
        }
      })
      .catch((error) => {
        if (active && error?.name !== 'AbortError') setThreadError(messageFrom(error));
      })
      .finally(() => {
        if (active) setThreadLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [activeTab, api, refreshKey, selectedConversationId]);

  useEffect(() => {
    if (activeTab !== 'messages') return undefined;
    let active = true;
    const poll = async () => {
      try {
        const response = await api('/customer/conversations');
        if (active && Array.isArray(response?.data)) setConversations(response.data);
        if (active && selectedConversationId) {
          const messages = await api(`/customer/conversations/${selectedConversationId}/messages`);
          if (Array.isArray(messages?.data)) {
            setThread(messages.data);
            setConversations((items) => items.map((item) => (
              String(item.id) === String(selectedConversationId) ? { ...item, unreadCount: 0 } : item
            )));
          }
        }
      } catch (error) {
        if (active && error?.name !== 'AbortError') setErrors((current) => ({ ...current, conversations: messageFrom(error) }));
      }
    };
    const timer = window.setInterval(poll, 12000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [activeTab, api, selectedConversationId]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const response = await api('/customer/notifications', { signal: controller.signal });
        if (!Array.isArray(response?.data)) throw new Error('Notifications could not be loaded.');
        if (!active) return;
        setNotifications(response.data);
        setNotificationUnreadTotal(Number.isFinite(response.unreadCount)
          ? Math.max(0, response.unreadCount)
          : getEngagementUnreadCount(response.data));
      } catch (error) {
        if (active && error?.name !== 'AbortError') {
          setErrors((current) => ({ ...current, notifications: messageFrom(error) }));
        }
      }
    };
    const timer = window.setInterval(poll, 30000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [api]);

  function showNotice(message) {
    setNotice(message);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(''), 3500);
  }

  async function removeFavorite(item) {
    const key = item.itemKey || `${item.item_type}:${item.id}`;
    setBusy(key);
    setErrors((current) => ({ ...current, favorites: '' }));
    try {
      await api(discoverFavoritePath(item), { method: 'DELETE' });
      setFavorites((current) => current.filter((entry) => entry.itemKey !== key));
      showNotice(`${item.title} removed from favorites.`);
    } catch (error) {
      setErrors((current) => ({ ...current, favorites: messageFrom(error) }));
    } finally {
      setBusy('');
    }
  }

  async function startBooking(item) {
    if (item.item_type === 'event') {
      onNavigate(`/events/${encodeURIComponent(item.id)}`);
      return;
    }
    if (!item.serviceId) {
      setBookingError('This provider has no bookable service listed yet.');
      setBookingItem(item);
      return;
    }
    setBookingError('');
    setBookingItem(item);
    setBookingBusy(true);
    try {
      const response = await api('/customer/events');
      const events = Array.isArray(response?.data) ? response.data : [];
      setBookingEvents(events);
      setBookingEventId(events.length ? String(events[0].id) : '');
      if (!events.length) setBookingError('Create an event before requesting a booking.');
    } catch (error) {
      setBookingError(messageFrom(error));
    } finally {
      setBookingBusy(false);
    }
  }

  async function submitBooking(event) {
    event.preventDefault();
    if (!bookingItem?.serviceId || !bookingEventId) return;
    setBookingBusy(true);
    setBookingError('');
    try {
      await api('/customer/bookings', {
        method: 'POST',
        body: JSON.stringify({ eventId: Number(bookingEventId), serviceId: Number(bookingItem.serviceId) }),
      });
      setBookingItem(null);
      showNotice('Booking request sent.');
    } catch (error) {
      setBookingError(messageFrom(error));
    } finally {
      setBookingBusy(false);
    }
  }

  function beginReview(bookingId) {
    setEditingReview(null);
    setReviewBookingId(String(bookingId));
    setReviewForm({ rating: 5, comment: '', photos: '' });
  }

  function beginEditReview(review) {
    setEditingReview(review);
    setReviewBookingId(String(review.bookingId));
    setReviewForm({
      rating: Number(review.rating),
      comment: review.comment || '',
      photos: (review.photos || []).join('\n'),
    });
  }

  async function saveReview(event) {
    event.preventDefault();
    const photos = parseReviewPhotoUrls(reviewForm.photos);
    setBusy('review');
    setErrors((current) => ({ ...current, reviews: '' }));
    try {
      if (editingReview) {
        await api(`/customer/reviews/${editingReview.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            rating: Number(reviewForm.rating),
            comment: reviewForm.comment,
            photos,
          }),
        });
        showNotice('Review updated.');
      } else {
        await api('/customer/reviews', {
          method: 'POST',
          body: JSON.stringify({
            bookingId: Number(reviewBookingId),
            rating: Number(reviewForm.rating),
            comment: reviewForm.comment,
            photos,
          }),
        });
        showNotice('Review submitted.');
      }
      setEditingReview(null);
      setReviewForm({ rating: 5, comment: '', photos: '' });
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setErrors((current) => ({ ...current, reviews: messageFrom(error) }));
    } finally {
      setBusy('');
    }
  }

  async function deleteReview(review) {
    if (!window.confirm(`Delete your review for ${review.serviceTitle || review.vendorName}?`)) return;
    setBusy(`review-${review.id}`);
    setErrors((current) => ({ ...current, reviews: '' }));
    try {
      await api(`/customer/reviews/${review.id}`, { method: 'DELETE' });
      if (editingReview?.id === review.id) setEditingReview(null);
      showNotice('Review deleted.');
      setRefreshKey((current) => current + 1);
    } catch (error) {
      setErrors((current) => ({ ...current, reviews: messageFrom(error) }));
    } finally {
      setBusy('');
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!selectedConversationId || !messageText.trim()) return;
    setBusy('message');
    setThreadError('');
    try {
      const response = await api(`/customer/conversations/${selectedConversationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: messageText.trim() }),
      });
      setThread((current) => [...current, response.data]);
      setMessageText('');
      const conversationsResponse = await api('/customer/conversations');
      if (Array.isArray(conversationsResponse?.data)) setConversations(conversationsResponse.data);
    } catch (error) {
      setThreadError(messageFrom(error));
    } finally {
      setBusy('');
    }
  }

  async function markNotificationRead(notification) {
    if (notification.read || notification.status === 'read') return;
    setBusy(`notification-${notification.id}`);
    try {
      await api('/customer/notifications/read', {
        method: 'POST',
        body: JSON.stringify({ id: Number(notification.id) }),
      });
      setNotifications((items) => items.map((item) => (
        item.id === notification.id ? { ...item, read: true, status: 'read' } : item
      )));
      setNotificationUnreadTotal((count) => Math.max(0, (count ?? getEngagementUnreadCount(notifications)) - 1));
    } catch (error) {
      setErrors((current) => ({ ...current, notifications: messageFrom(error) }));
    } finally {
      setBusy('');
    }
  }

  async function markAllNotificationsRead() {
    setBusy('notifications');
    try {
      await api('/customer/notifications/read', { method: 'POST', body: JSON.stringify({}) });
      setNotifications((items) => items.map((item) => ({ ...item, read: true, status: 'read' })));
      setNotificationUnreadTotal(0);
      showNotice('All notifications marked as read.');
    } catch (error) {
      setErrors((current) => ({ ...current, notifications: messageFrom(error) }));
    } finally {
      setBusy('');
    }
  }

  function handleTabKeyDown(event, index) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === 'Home' ? 0
      : event.key === 'End' ? TABS.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    document.getElementById(`engagement-tab-${TABS[nextIndex][0]}`)?.focus();
  }

  const tabCounts = {
    favorites: favorites.length,
    reviews: reviews.length,
    messages: unreadMessages,
    notifications: unreadNotifications,
  };

  return <section className="customer-engagement">
    <header className="engagement-hero">
      {heroImage && <img className="engagement-hero-image" src={heroImage} alt="" aria-hidden="true"/>}
      <div className="engagement-hero-copy">
        <p className="engagement-eyebrow">YOUR EVENTHUB</p>
        <h1>Engagement</h1>
        <p>Your favorites, reviews, messages and notifications all in one place.</p>
      </div>
      <span className="engagement-hero-script" aria-hidden="true">Plan. Book. Celebrate.</span>
    </header>

    {notice && <div className="engagement-toast" role="status">{notice}</div>}

    <nav className="engagement-tabs" role="tablist" aria-label="Engagement sections">
      {TABS.map(([id, label, Icon], index) => <button
        id={`engagement-tab-${id}`}
        key={id}
        type="button"
        role="tab"
        aria-selected={activeTab === id}
        aria-controls={`engagement-panel-${id}`}
        tabIndex={activeTab === id ? 0 : -1}
        onKeyDown={(event) => handleTabKeyDown(event, index)}
        onClick={() => onNavigate(id)}
      ><Icon size={18} aria-hidden="true"/><span>{label}</span>{tabCounts[id] > 0 && <span className="engagement-tab-count">{tabCounts[id]}</span>}</button>)}
    </nav>

    <div className="engagement-content">
      <div className="engagement-main-column">
        {loading ? <EngagementSkeleton variant={activeTab}/> : <>
          {errors[activeTab] && <div className="engagement-error" role="alert">
            <span>{errors[activeTab]}</span>
            <button type="button" onClick={() => setRefreshKey((current) => current + 1)}>Try again</button>
          </div>}
          <div id={`engagement-panel-${activeTab}`} role="tabpanel" aria-labelledby={`engagement-tab-${activeTab}`} tabIndex={0}>
            {activeTab === 'favorites' && <section className="engagement-panel">
              <div className="engagement-section-heading"><div><h2>Saved for later</h2><p>Events, services and providers you have saved.</p></div><span>{favorites.length} saved</span></div>
              {favorites.length ? <div className="engagement-favorite-grid">{favorites.map((item) => <article className="engagement-favorite-card" key={item.itemKey}>
                <div className="engagement-favorite-image">
                  {item.imageUrl ? <img src={item.imageUrl} alt="" loading="lazy"/> : <span aria-hidden="true"><Heart size={28}/></span>}
                  <span className="engagement-kind">{item.category || item.item_type}</span>
                  <button type="button" className="engagement-remove-button" aria-label={`Remove ${item.title} from favorites`} disabled={busy === item.itemKey} onClick={() => removeFavorite(item)}><X size={17}/></button>
                </div>
                <div className="engagement-favorite-body">
                  <h3>{item.title}</h3>
                  <p className="engagement-favorite-provider">{item.providerName || 'EventHub provider'}</p>
                  <p className="engagement-location"><MapPin size={14}/>{item.location || 'Location available on request'}</p>
                  <div className="engagement-favorite-meta">
                    <span><Star size={14} fill="currentColor"/>{item.rating > 0 ? item.rating.toFixed(1) : 'New'}</span>
                    <strong>{item.item_type === 'event' && item.eventDate
                      ? formatDate(item.eventDate, { month: 'short', day: 'numeric' })
                      : item.price == null ? 'Request a quote' : `${item.currency || 'ETB'} ${Number(item.price).toLocaleString()}`}</strong>
                  </div>
                  <div className="engagement-card-actions">
                    <button className="engagement-button-secondary" type="button" onClick={() => item.item_type === 'event'
                      ? onNavigate(`/events/${encodeURIComponent(item.id)}`)
                      : onNavigate('services')}>View details</button>
                    <button className="engagement-button-primary" type="button" onClick={() => startBooking(item)}>{item.item_type === 'event' ? 'Open event' : 'Book'}</button>
                  </div>
                </div>
              </article>)}</div> : <div className="engagement-empty"><Heart size={28}/><h3>No favorites yet</h3><p>Save public events, services and providers to find them here.</p><button className="engagement-button-secondary" type="button" onClick={() => onNavigate('discover')}>Discover listings</button></div>}
            </section>}

            {activeTab === 'reviews' && <section className="engagement-panel engagement-reviews">
              <div className="engagement-section-heading"><div><h2>Your reviews</h2><p>Share feedback about completed bookings.</p></div><span>{reviews.length} reviews</span></div>
              <section className="engagement-write-review">
                <div className="engagement-write-heading"><span className="engagement-icon-tile"><Star size={19}/></span><div><h3>{editingReview ? 'Edit your review' : 'Write a review'}</h3><p>{editingReview ? 'Update your rating and feedback.' : 'Reviews are available after a booking is completed.'}</p></div></div>
                {eligibleBookings.length > 0 || editingReview ? <form onSubmit={saveReview}>
                  {!editingReview && <label className="engagement-field"><span>Completed booking</span><select value={reviewBookingId} onChange={(event) => setReviewBookingId(event.target.value)} required>
                    {eligibleBookings.map((booking) => <option value={booking.id} key={booking.id}>{booking.vendorName} · {booking.serviceTitle} · {booking.eventTitle}</option>)}
                  </select></label>}
                  <fieldset className="engagement-rating-field"><legend>Your rating</legend><div className="engagement-star-picker">
                    {[1, 2, 3, 4, 5].map((rating) => <button key={rating} type="button" aria-label={`${rating} star${rating === 1 ? '' : 's'}`} aria-pressed={Number(reviewForm.rating) >= rating} onClick={() => setReviewForm((current) => ({ ...current, rating }))}><Star size={24} fill={Number(reviewForm.rating) >= rating ? 'currentColor' : 'none'}/></button>)}
                  </div></fieldset>
                  <label className="engagement-field"><span>Comment <small>(optional)</small></span><textarea rows="3" maxLength="2000" value={reviewForm.comment} onChange={(event) => setReviewForm((current) => ({ ...current, comment: event.target.value }))} placeholder="Tell others about your experience"/></label>
                  <label className="engagement-field"><span>Photo URLs <small>(optional, one HTTPS URL per line)</small></span><textarea rows="2" maxLength="10240" value={reviewForm.photos} onChange={(event) => setReviewForm((current) => ({ ...current, photos: event.target.value }))} placeholder="https://example.com/photo.jpg"/></label>
                  {photoUrls.length > 0 && <div className="engagement-review-photo-preview" aria-label="Review photo previews">{photoUrls.map((url) => <img src={url} alt="Review upload preview" key={url} loading="lazy"/>)}</div>}
                  <div className="engagement-form-actions"><button className="engagement-button-secondary" type="button" onClick={() => { setEditingReview(null); setReviewForm({ rating: 5, comment: '', photos: '' }); }}>Cancel</button><button className="engagement-button-primary" type="submit" disabled={busy === 'review'}>{busy === 'review' ? 'Saving…' : editingReview ? 'Save changes' : 'Submit review'}</button></div>
                </form> : <div className="engagement-review-empty"><p>No completed bookings are waiting for a review.</p><button className="engagement-button-secondary" type="button" onClick={() => onNavigate('bookings')}>View bookings</button></div>}
              </section>
              <div className="engagement-section-heading"><div><h2>My reviews</h2><p>Manage the feedback you have shared.</p></div></div>
              {reviews.length ? <div className="engagement-review-list">{reviews.map((review) => <article className="engagement-review-card" key={review.id}>
                <Avatar name={review.vendorName}/>
                <div className="engagement-review-copy"><div className="engagement-review-title"><div><h3>{review.vendorName}</h3><p>{review.serviceTitle || 'Service'} · {review.eventTitle || 'Completed booking'}</p></div><time>{formatDate(review.createdAt)}</time></div>
                  <div className="engagement-review-stars" aria-label={`${review.rating} out of 5 stars`}>{Array.from({ length: 5 }, (_, index) => <Star key={index} size={15} fill={index < review.rating ? 'currentColor' : 'none'}/>)}</div>
                  {review.comment && <p className="engagement-review-comment">{review.comment}</p>}
                  {review.photos?.length > 0 && <div className="engagement-review-photo-preview">{review.photos.map((url) => <img src={url} alt="" loading="lazy" key={url}/>)}</div>}
                </div>
                <div className="engagement-review-actions"><button type="button" className="engagement-icon-button" aria-label={`Edit review for ${review.serviceTitle || review.vendorName}`} onClick={() => beginEditReview(review)}><Star size={16}/></button><button type="button" className="engagement-icon-button is-danger" aria-label={`Delete review for ${review.serviceTitle || review.vendorName}`} disabled={busy === `review-${review.id}`} onClick={() => deleteReview(review)}><Trash2 size={16}/></button></div>
              </article>)}</div> : <div className="engagement-empty compact"><Star size={24}/><p>You have not written a review yet.</p></div>}
            </section>}

            {activeTab === 'messages' && <section className="engagement-messages-layout">
              <aside className="engagement-inbox" aria-label="Conversations">
                <div className="engagement-inbox-heading"><h2><MessageCircle size={20}/>Messages</h2>{unreadMessages > 0 && <span>{unreadMessages} unread</span>}</div>
                <label className="engagement-search"><Search size={16}/><input aria-label="Search conversations" placeholder="Search conversations..." value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)}/></label>
                <div className="engagement-conversation-list">
                  {errors.conversations ? <div className="engagement-inline-error" role="alert">{errors.conversations}</div>
                    : filteredConversations.length ? filteredConversations.map((conversation) => <button
                      type="button"
                      key={conversation.id}
                      className={`engagement-conversation${String(conversation.id) === String(selectedConversationId) ? ' is-selected' : ''}`}
                      aria-current={String(conversation.id) === String(selectedConversationId) ? 'true' : undefined}
                      onClick={() => setSelectedConversationId(conversation.id)}
                    ><Avatar name={conversation.vendorName}/><span className="engagement-conversation-copy"><strong>{conversation.vendorName}</strong><small>{conversation.lastMessage || `${conversation.serviceTitle} · ${conversation.eventTitle}`}</small></span><span className="engagement-conversation-meta"><time>{formatTime(conversation.lastMessageAt)}</time>{conversation.unreadCount > 0 && <b>{conversation.unreadCount}</b>}</span></button>)
                      : <div className="engagement-empty compact"><MessageCircle size={24}/><p>{conversationSearch ? 'No conversations match your search.' : 'No conversations yet. Send a message from a booking to get started.'}</p></div>}
                </div>
              </aside>
              <section className="engagement-thread" aria-label="Conversation messages">
                {selectedConversationId && conversations.find((item) => String(item.id) === String(selectedConversationId)) ? <>
                  {(() => {
                    const selected = conversations.find((item) => String(item.id) === String(selectedConversationId));
                    return <header className="engagement-thread-header"><Avatar name={selected.vendorName}/><div><h2>{selected.vendorName}</h2><p>{selected.serviceTitle} · {selected.eventTitle}</p></div><span className="engagement-thread-status"><span/>Booking conversation</span></header>;
                  })()}
                  {threadError && <p className="engagement-inline-error" role="alert">{threadError}</p>}
                  <div className="engagement-thread-messages" aria-live="polite">
                    {threadLoading ? <EngagementSkeleton variant="messages"/> : thread.length
                      ? thread.map((message) => <article key={message.id} className={`engagement-bubble-row${Number(message.senderId) === Number(user?.id) ? ' is-mine' : ''}`}>
                        {Number(message.senderId) !== Number(user?.id) && <Avatar name={message.senderName}/>}
                        <div className="engagement-bubble"><p>{message.body}</p><time><Clock3 size={12}/>{formatTime(message.createdAt)}</time></div>
                      </article>)
                      : <div className="engagement-empty compact"><MessageCircle size={24}/><p>Start the conversation with your provider.</p></div>}
                  </div>
                  <form className="engagement-message-form" onSubmit={sendMessage}>
                    <label className="engagement-message-input"><span className="sr-only">Type your message</span><input value={messageText} maxLength="4000" onChange={(event) => setMessageText(event.target.value)} placeholder="Type your message..." required/></label>
                    <button type="submit" className="engagement-send-button" aria-label="Send message" disabled={busy === 'message' || !messageText.trim()}><Send size={18}/></button>
                  </form>
                </> : <div className="engagement-empty"><MessageCircle size={30}/><h3>Choose a conversation</h3><p>Your booking conversations will appear here.</p></div>}
              </section>
            </section>}

            {activeTab === 'notifications' && <section className="engagement-panel">
              <div className="engagement-section-heading"><div><h2>Notifications</h2><p>Stay up to date with activity on your account.</p></div><button className="engagement-button-secondary" type="button" disabled={!unreadNotifications || busy === 'notifications'} onClick={markAllNotificationsRead}><Check size={15}/>Mark all as read</button></div>
              <div className="engagement-notification-toolbar"><span>{unreadNotifications} unread</span><label>Filter by type<select aria-label="Filter notifications by type" value={notificationType} onChange={(event) => setNotificationType(event.target.value)}>
                <option value="all">All types</option>
                {[...new Set(notifications.map((item) => item.type).filter(Boolean))].sort().map((type) => <option value={type} key={type}>{type.replace(/[_-]/g, ' ')}</option>)}
              </select></label></div>
              {notificationGroups.length ? notificationGroups.map(({ label, notifications: group }) => <section className="engagement-notification-group" key={label}>
                <h3>{label}</h3>{group.map((notification) => <article className={`engagement-notification${notification.read ? '' : ' is-unread'}`} key={notification.id}>
                  <span className="engagement-notification-icon"><Bell size={17}/></span><div><strong>{notification.title}</strong><p>{notification.message}</p><time>{formatDate(notification.createdAt, { month: 'short', day: 'numeric' })} · {formatTime(notification.createdAt)}</time></div>
                  {!notification.read && <button className="engagement-button-secondary small" type="button" disabled={busy === `notification-${notification.id}`} onClick={() => markNotificationRead(notification)}>Mark read</button>}
                </article>)}
              </section>) : <div className="engagement-empty"><Bell size={28}/><h3>No notifications found</h3><p>{notificationType === 'all' ? 'You are all caught up.' : 'Try choosing another notification type.'}</p></div>}
            </section>}
          </div>
        </>}
      </div>

      <aside className="engagement-rail">
        <section className="engagement-rail-card engagement-quick-actions">
          <h2>Quick actions</h2>
          <button type="button" onClick={() => onNavigate('favorites')}><Heart size={18}/>View favorites<ArrowRight size={15}/></button>
          <button type="button" onClick={() => onNavigate('reviews')}><Star size={18}/>Write a review<ArrowRight size={15}/></button>
          <button type="button" onClick={() => onNavigate('notifications')}><Bell size={18}/>Check notifications{unreadNotifications > 0 && <b>{unreadNotifications}</b>}</button>
        </section>
        <section className="engagement-rail-card engagement-recent-notifications">
          <div className="engagement-rail-heading"><h2><Bell size={17}/>Recent notifications</h2><button type="button" onClick={() => onNavigate('notifications')}>View all <ArrowRight size={14}/></button></div>
          {notifications.slice(0, 4).map((notification) => <article key={notification.id} className={notification.read ? '' : 'is-unread'}><span><Bell size={15}/></span><div><strong>{notification.title}</strong><p>{notification.message}</p></div><time>{formatTime(notification.createdAt)}</time></article>)}
          {!notifications.length && <p className="engagement-rail-empty">No recent notifications.</p>}
        </section>
      </aside>
    </div>

    {bookingItem && <div className="engagement-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !bookingBusy && setBookingItem(null)}>
      <form className="engagement-booking-modal" onSubmit={submitBooking}>
        <div className="engagement-modal-header"><div><span>BOOKING REQUEST</span><h2>{bookingItem.title}</h2></div><button type="button" className="engagement-icon-button" aria-label="Close booking dialog" disabled={bookingBusy} onClick={() => setBookingItem(null)}><X size={18}/></button></div>
        {bookingError && <p className="engagement-inline-error" role="alert">{bookingError}</p>}
        {bookingBusy && !bookingEvents.length ? <EngagementSkeleton variant="favorites"/> : bookingEvents.length > 0 && <label className="engagement-field"><span>Choose an event</span><select value={bookingEventId} onChange={(event) => setBookingEventId(event.target.value)} required>{bookingEvents.map((event) => <option value={event.id} key={event.id}>{event.title} · {formatDate(event.startDate || event.date)}</option>)}</select></label>}
        <div className="engagement-form-actions"><button type="button" className="engagement-button-secondary" onClick={() => setBookingItem(null)} disabled={bookingBusy}>Cancel</button><button type="submit" className="engagement-button-primary" disabled={bookingBusy || !bookingEventId || !bookingItem.serviceId}>Send booking request</button></div>
      </form>
    </div>}
  </section>;
}
