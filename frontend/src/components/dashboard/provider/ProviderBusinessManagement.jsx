import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Building2,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  ImagePlus,
  Mail,
  MapPin,
  Phone,
  Save,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import apiClient from '../../../api/axios.js';
import './ProviderBusinessManagement.css';

const TABS = [
  { id: 'profile', label: 'Business Profile', icon: Building2 },
  { id: 'verification', label: 'Verification & Documents', icon: ShieldCheck },
  { id: 'team', label: 'Team', icon: Users },
  { id: 'policies', label: 'Policies', icon: FileText },
  { id: 'preview', label: 'Public Preview', icon: Eye },
];

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function responseData(response) {
  const body = response?.data;
  if (body && Object.prototype.hasOwnProperty.call(body, 'data')) return body.data;
  return body ?? null;
}

function toProfileForm(profile) {
  return {
    businessName: profile?.businessName || '',
    categoryId: profile?.categoryId || '',
    city: profile?.city || profile?.serviceLocation || '',
    address: profile?.address || '',
    description: profile?.description || '',
    phone: profile?.phone || '',
    website: profile?.website || '',
    serviceAreas: (profile?.serviceAreas || []).join(', '),
    hours: profile?.hours || {},
    notificationPreferences: profile?.notificationPreferences || {},
    bookingPreferences: profile?.bookingPreferences || {},
  };
}

function BusinessMedia({ media, alt, className = '' }) {
  const [url, setUrl] = useState('');
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!media?.id) {
      setUrl('');
      setUnavailable(false);
      return undefined;
    }
    setUrl('');
    setUnavailable(false);
    const controller = new AbortController();
    apiClient.get(`/vendor/media/${media.id}?format=url`, { signal: controller.signal })
      .then((response) => {
        const path = response.data?.url;
        if (!path) {
          setUnavailable(true);
          return;
        }
        const baseUrl = apiClient.defaults.baseURL;
        setUrl(path.startsWith('/api/') && baseUrl && !baseUrl.startsWith('/')
          ? new URL(path, baseUrl).toString()
          : path);
      })
      .catch((error) => {
        if (error.name !== 'CanceledError' && error.code !== 'ERR_CANCELED') setUnavailable(true);
      });
    return () => controller.abort();
  }, [media?.id]);

  if (url) return <img className={className} src={url} alt={alt}/>;
  return <div className={`provider-business-media-placeholder ${className}`} role="img" aria-label={unavailable ? `${alt} unavailable` : `${alt} not uploaded`}>
    <ImagePlus size={20}/><span>{unavailable ? 'Image unavailable' : 'Add image'}</span>
  </div>;
}

function statusText(status) {
  return String(status || 'pending').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default function ProviderBusinessManagement({ initialTab = 'profile', onNavigate }) {
  const [businessTab, setBusinessTab] = useState(initialTab);
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState({});
  const [categories, setCategories] = useState([]);
  const [media, setMedia] = useState([]);
  const [verification, setVerification] = useState(null);
  const [loading, setLoading] = useState(true);
  const [verificationLoading, setVerificationLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verificationError, setVerificationError] = useState('');
  const [notice, setNotice] = useState('');
  const [profileRetryKey, setProfileRetryKey] = useState(0);
  const [verificationRetryKey, setVerificationRetryKey] = useState(0);

  const loadProfile = useCallback(async (signal) => {
    const [profileResponse, categoriesResponse] = await Promise.all([
      apiClient.get('/vendor/profile', { signal }),
      apiClient.get('/vendor/categories', { signal }),
    ]);
    const nextProfile = responseData(profileResponse);
    setProfile(nextProfile);
    setForm(toProfileForm(nextProfile));
    setCategories(responseData(categoriesResponse) || []);
    if (!nextProfile) {
      setMedia([]);
      return;
    }
    const mediaResponse = await apiClient.get('/vendor/media', { signal });
    setMedia(responseData(mediaResponse) || []);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    loadProfile(controller.signal)
      .catch((requestError) => {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          setError(requestError.message || 'Business details could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [loadProfile, profileRetryKey]);

  useEffect(() => {
    if (!profile || businessTab !== 'verification' || verification) return undefined;
    const controller = new AbortController();
    setVerificationLoading(true);
    setVerificationError('');
    apiClient.get('/vendor/verification', { signal: controller.signal })
      .then((response) => setVerification(responseData(response)))
      .catch((requestError) => {
        if (requestError.name !== 'CanceledError' && requestError.code !== 'ERR_CANCELED') {
          setVerificationError(requestError.message || 'Verification details could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setVerificationLoading(false);
      });
    return () => controller.abort();
  }, [businessTab, verificationRetryKey, verification]);

  const logo = useMemo(() => media.find((item) => item.type === 'logo' && !item.serviceId), [media]);
  const cover = useMemo(() => media.find((item) => item.type === 'cover' && !item.serviceId), [media]);
  const profileCompletion = [
    form.businessName,
    form.categoryId,
    form.description,
    form.city,
    form.phone,
    logo,
    cover,
  ].filter(Boolean).length;
  const isComplete = profileCompletion === 7;

  function chooseTab(tab) {
    setBusinessTab(tab);
    setNotice('');
    if (tab === 'verification' && initialTab !== 'verification') onNavigate?.('verification');
    else if (tab !== 'verification' && initialTab === 'verification') onNavigate?.('profile');
  }

  function updateForm(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function saveProfile(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        businessName: form.businessName.trim(),
        categoryId: form.categoryId ? Number(form.categoryId) : null,
        city: form.city.trim(),
        address: form.address.trim() || null,
        description: form.description.trim(),
        phone: form.phone.trim() || null,
        website: form.website.trim() || null,
        serviceAreas: form.serviceAreas.split(',').map((area) => area.trim()).filter(Boolean),
        operatingHours: form.hours,
        notificationPreferences: form.notificationPreferences,
        bookingPreferences: form.bookingPreferences,
      };
      const response = profile
        ? await apiClient.patch('/vendor/profile', payload)
        : await apiClient.post('/vendor/profile', payload);
      const nextProfile = responseData(response);
      setProfile(nextProfile);
      setForm(toProfileForm(nextProfile));
      setNotice('Business profile saved.');
    } catch (requestError) {
      setError(requestError.message || 'Business profile could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function uploadMedia(event, type) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      setError('Choose a JPG, PNG, or WebP image no larger than 5 MB.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const params = new URLSearchParams({ type, filename: file.name });
      const response = await apiClient.post(`/vendor/media?${params}`, file, {
        headers: { 'Content-Type': file.type },
      });
      const item = responseData(response);
      if (!item?.id) throw new Error('The image upload response was incomplete.');
      setMedia((current) => [item, ...current]);
      setNotice(`${type === 'logo' ? 'Logo' : 'Cover image'} uploaded.`);
    } catch (requestError) {
      setError(requestError.message || 'The business image could not be uploaded.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMedia(item) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiClient.delete(`/vendor/media/${item.id}`);
      setMedia((current) => current.filter((entry) => entry.id !== item.id));
      setNotice(`${item.type === 'logo' ? 'Logo' : 'Cover image'} removed.`);
    } catch (requestError) {
      setError(requestError.message || 'The business image could not be removed.');
    } finally {
      setBusy(false);
    }
  }

  async function loadVerification() {
    setVerificationError('');
    try {
      const response = await apiClient.get('/vendor/verification');
      setVerification(responseData(response));
      return true;
    } catch (requestError) {
      setVerificationError(requestError.message || 'Verification details could not be loaded.');
      return false;
    }
  }

  async function uploadDocuments(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    const invalid = files.find((file) => !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type) || file.size > 5 * 1024 * 1024);
    if (invalid) {
      setVerificationError('Upload PDF, JPEG, or PNG files that are no larger than 5 MB each.');
      return;
    }
    if (!files.length) return;
    setBusy(true);
    setVerificationError('');
    try {
      for (const file of files) {
        const params = new URLSearchParams({ filename: file.name });
        await apiClient.post(`/vendor/verification/documents?${params}`, file, {
          headers: { 'Content-Type': file.type },
        });
      }
      if (await loadVerification()) setNotice('Verification document uploaded.');
    } catch (requestError) {
      setVerificationError(requestError.message || 'Verification documents could not be uploaded.');
    } finally {
      setBusy(false);
    }
  }

  async function downloadDocument(document) {
    try {
      const response = await apiClient.get(`/vendor/verification/documents/${document.id}`, { responseType: 'blob' });
      if (!response.data?.size) throw new Error('The verification document is empty or unavailable.');
      const objectUrl = URL.createObjectURL(response.data);
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = document.original_name || 'verification-document';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (requestError) {
      setVerificationError(requestError.message || 'The verification document could not be downloaded.');
    }
  }

  if (loading) return <section className="provider-business-loading" aria-label="Loading business management" aria-busy="true">
    <div/><div/><div/>
  </section>;
  if (error && !profile) return <section className="provider-business-error" role="alert">
    <h1>Business details unavailable</h1><p>{error}</p>
    <button className="button" type="button" onClick={() => setProfileRetryKey((current) => current + 1)}>Retry</button>
  </section>;

  const categoriesList = Array.isArray(categories) ? categories : categories?.categories || [];
  const status = profile?.verificationStatus || 'pending';

  if (!profile) return <section className="provider-business-page">
    <header className="provider-business-hero">
      <div className="provider-business-hero-shade"/>
      <span className="provider-business-hero-icon"><Building2 size={25}/></span>
      <div className="provider-business-hero-copy"><h1>Set up your business profile</h1><p>Enter your business details to activate provider management.</p></div>
    </header>
    {error && <div className="provider-business-alert" role="alert">{error}<button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15}/></button></div>}
    <form className="provider-business-card provider-business-profile-form" onSubmit={saveProfile}>
      <header className="provider-business-card-heading"><div><h2><Building2 size={17}/>Business Profile</h2><p>Your profile will remain pending until it is reviewed.</p></div></header>
      <div className="provider-business-form-grid">
        <label><span>Business Name <b>*</b></span><input required minLength="2" maxLength="160" value={form.businessName} onChange={(event) => updateForm('businessName', event.target.value)}/></label>
        <label><span>Category <b>*</b></span><select required value={form.categoryId} onChange={(event) => updateForm('categoryId', event.target.value)}><option value="">Choose category</option>{categoriesList.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label className="wide"><span>Description <b>*</b></span><textarea required maxLength="10000" rows="3" value={form.description} onChange={(event) => updateForm('description', event.target.value)}/></label>
        <label><span>City</span><input maxLength="120" value={form.city} onChange={(event) => updateForm('city', event.target.value)}/></label>
        <label><span>Address</span><input maxLength="255" value={form.address} onChange={(event) => updateForm('address', event.target.value)}/></label>
      </div>
      <footer className="provider-business-form-actions">
        <button className="button" type="submit" disabled={busy || categoriesList.length === 0}><Save size={15}/>{busy ? 'Creating…' : 'Create Business Profile'}</button>
        {categoriesList.length === 0 && <p role="status">No active service categories are available. Contact support to continue.</p>}
      </footer>
    </form>
  </section>;

  return <section className="provider-business-page">
    <header className="provider-business-hero">
      {cover && <BusinessMedia media={cover} alt="Business cover" className="provider-business-hero-image"/>}
      <div className="provider-business-hero-shade"/>
      <span className="provider-business-hero-icon"><Building2 size={25}/></span>
      <div className="provider-business-hero-copy"><h1>Business Management</h1><p>Manage your business profile, verification and operations.</p></div>
      <label className="provider-business-cover-upload" title="Upload a business cover image">
        <Upload size={15}/><span>Change Cover</span>
        <input aria-label="Upload business cover" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadMedia(event, 'cover')}/>
      </label>
    </header>

    {error && <div className="provider-business-alert" role="alert">{error}<button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X size={15}/></button></div>}
    {notice && <div className="provider-business-notice" role="status">{notice}<button type="button" aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={15}/></button></div>}

    <nav className="provider-business-tabs" aria-label="Business management sections">
      {TABS.map(({ id, label, icon: Icon }) => <button
        key={id}
        type="button"
        className={businessTab === id ? 'selected' : ''}
        aria-current={businessTab === id ? 'page' : undefined}
        onClick={() => chooseTab(id)}
      ><Icon size={16}/>{label}</button>)}
    </nav>

    {businessTab === 'profile' && <div className="provider-business-layout">
      <form className="provider-business-card provider-business-profile-form" onSubmit={saveProfile}>
        <header className="provider-business-card-heading">
          <div><h2><Building2 size={17}/>Business Profile</h2><p>Update your business information and contact details.</p></div>
          <span className={`provider-business-completion ${isComplete ? 'complete' : ''}`}><CheckCircle2 size={15}/>{isComplete ? 'Profile Complete' : `${profileCompletion}/7 complete`}</span>
        </header>
        <div className="provider-business-brand-images">
          <div className="provider-business-logo-card">
            <BusinessMedia media={logo} alt="Business logo" className="provider-business-logo"/>
            <label className="provider-business-image-button"><Upload size={13}/>Change Logo<input aria-label="Upload business logo" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadMedia(event, 'logo')}/></label>
          </div>
          <div className="provider-business-cover-card">
            <BusinessMedia media={cover} alt="Business cover" className="provider-business-cover-preview"/>
            <label className="provider-business-image-button"><Upload size={13}/>Change Cover<input aria-label="Upload business cover image" type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => uploadMedia(event, 'cover')}/></label>
          </div>
        </div>
        <div className="provider-business-form-grid">
          <label><span>Business Name <b>*</b></span><input required minLength="2" maxLength="160" value={form.businessName} onChange={(event) => updateForm('businessName', event.target.value)}/></label>
          <label><span>Category <b>*</b></span><select required value={form.categoryId} onChange={(event) => updateForm('categoryId', event.target.value)}><option value="">Choose category</option>{categoriesList.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label className="wide"><span>Description <b>*</b></span><textarea required maxLength="10000" rows="3" value={form.description} onChange={(event) => updateForm('description', event.target.value)}/><small>{form.description.length}/10000</small></label>
          <label><span>Contact Phone</span><input type="tel" maxLength="40" value={form.phone} onChange={(event) => updateForm('phone', event.target.value)}/></label>
          <label><span>Email Address</span><input type="email" value={profile?.email || ''} readOnly/></label>
          <label><span>City</span><input maxLength="120" value={form.city} onChange={(event) => updateForm('city', event.target.value)}/></label>
          <label><span>Address</span><input maxLength="255" value={form.address} onChange={(event) => updateForm('address', event.target.value)}/></label>
          <label><span>Website</span><input type="url" maxLength="255" value={form.website} onChange={(event) => updateForm('website', event.target.value)} placeholder="https://example.com"/></label>
          <label><span>Service Areas</span><input value={form.serviceAreas} onChange={(event) => updateForm('serviceAreas', event.target.value)} placeholder="Add locations separated by commas"/></label>
        </div>
        <details className="provider-business-hours">
          <summary>Working Hours</summary>
          <div className="provider-business-hours-grid">{WEEKDAYS.map((day) => <label key={day}><span>{day}</span><input maxLength="80" placeholder="Closed or 09:00-17:00" value={form.hours?.[day.toLowerCase()] || ''} onChange={(event) => updateForm('hours', { ...form.hours, [day.toLowerCase()]: event.target.value })}/></label>)}</div>
        </details>
        <footer className="provider-business-form-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={() => setForm(toProfileForm(profile))}>Cancel</button>
          <button className="button" type="submit" disabled={busy}><Save size={15}/>{busy ? 'Saving…' : 'Save Changes'}</button>
        </footer>
      </form>

      <aside className="provider-business-rail">
        <section className="provider-business-card provider-business-verification-card">
          <header><span className="provider-business-status-icon"><ShieldCheck size={23}/></span><h2>Verification Status</h2><span className={`provider-business-status-pill ${status}`}>{statusText(status)}</span></header>
          <p>{status === 'verified' ? 'Your business has been verified and can receive bookings.' : 'Complete verification to make your business eligible for bookings.'}</p>
          <button className="provider-business-link-row" type="button" onClick={() => chooseTab('verification')}><BadgeCheck size={15}/><span>View verification details</span><span className="arrow">→</span></button>
        </section>
        <section className="provider-business-card provider-business-quick-actions">
          <h2><span>ϟ</span>Quick Actions</h2>
          <button type="button" onClick={() => chooseTab('verification')}><Upload size={15}/>Upload Document</button>
          <button type="button" onClick={() => chooseTab('preview')}><Eye size={15}/>View Public Preview</button>
        </section>
        <section className="provider-business-card provider-business-preview-card">
          <header><h2><Eye size={17}/>Business Preview</h2><button type="button" onClick={() => chooseTab('preview')}>View Full Profile →</button></header>
          {cover ? <BusinessMedia media={cover} alt="Business cover preview" className="provider-business-preview-cover"/> : <div className="provider-business-preview-cover empty"><ImagePlus size={20}/>No cover image</div>}
          <div className="provider-business-preview-info">
            <BusinessMedia media={logo} alt="Business logo preview" className="provider-business-preview-logo"/>
            <div><strong>{form.businessName || 'Your business name'}</strong><span>{profile?.businessType || 'Business category'}</span><p>{form.description || 'Add a description to tell customers about your business.'}</p></div>
          </div>
        </section>
      </aside>
    </div>}

    {businessTab === 'verification' && <section className="provider-business-card provider-business-secondary-panel">
      <header className="provider-business-card-heading"><div><h2><ShieldCheck size={18}/>Verification & Documents</h2><p>Review your business verification status and securely manage submitted documents.</p></div><span className={`provider-business-status-pill ${verification?.status || status}`}>{statusText(verification?.status || status)}</span></header>
      {verificationError && <div className="provider-business-alert" role="alert">{verificationError}<button type="button" onClick={() => setVerificationRetryKey((current) => current + 1)}>Retry</button></div>}
      {verificationLoading ? <div className="provider-business-inline-loading" role="status">Loading verification details…</div> : <>
        <div className="provider-business-verification-summary"><ShieldCheck size={25}/><div><strong>{statusText(verification?.status || status)}</strong><span>{verification?.reasons?.[0] || verification?.reviewProgress || 'Verification status from your provider profile.'}</span></div>{verification?.submittedAt && <small>Submitted {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(verification.submittedAt))}</small>}</div>
        {['pending', 'under_review', 'information_requested'].includes(verification?.status || status) && <label className="provider-business-document-upload"><Upload size={19}/><strong>{busy ? 'Uploading…' : 'Upload verification documents'}</strong><span>PDF, JPEG, or PNG · up to 5 MB per file</span><input type="file" accept="application/pdf,image/jpeg,image/png" multiple disabled={busy} onChange={uploadDocuments}/></label>}
        <div className="provider-business-documents">
          <h3>Submitted Documents</h3>
          {(verification?.documents || []).map((document) => <article key={document.id}><span className="provider-business-document-icon"><FileText size={17}/></span><div><strong>{document.original_name}</strong><small>{document.content_type} · {Math.ceil(document.file_size / 1024)} KB · Private document</small></div><button className="button secondary small" type="button" onClick={() => downloadDocument(document)}>Download</button></article>)}
          {!verification?.documents?.length && <p className="provider-business-muted">No documents have been submitted.</p>}
        </div>
        {(verification?.history || []).length > 0 && <div className="provider-business-documents"><h3>Verification History</h3>{verification.history.map((entry, index) => <article key={`${entry.created_at}-${index}`}><span className="provider-business-document-icon"><CheckCircle2 size={17}/></span><div><strong>{statusText(entry.to_status)}</strong><small>{entry.reason || 'Status updated'} · {new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(entry.created_at))}</small></div></article>)}</div>}
      </>}
    </section>}

    {businessTab === 'team' && <section className="provider-business-card provider-business-secondary-panel provider-business-empty">
      <Users size={30}/><h2>Team Management</h2><p>Team member management is not available for this business profile yet.</p><a className="button secondary" href="/contact">Contact Support</a>
    </section>}

    {businessTab === 'policies' && <form className="provider-business-card provider-business-secondary-panel provider-business-policies" onSubmit={saveProfile}>
      <header className="provider-business-card-heading"><div><h2><FileText size={18}/>Business Policies</h2><p>Manage the booking and notification preferences saved for your business.</p></div></header>
      <section><h3>Booking Preferences</h3>
        <label><span><strong>Accept custom quote requests</strong><small>Allow customers to ask for a custom price.</small></span><input type="checkbox" checked={form.bookingPreferences?.acceptsCustomQuotes === true} onChange={(event) => updateForm('bookingPreferences', { ...form.bookingPreferences, acceptsCustomQuotes: event.target.checked })}/></label>
        <label><span><strong>Allow same-day requests</strong><small>Allow customers to request bookings for today.</small></span><input type="checkbox" checked={form.bookingPreferences?.allowSameDay === true} onChange={(event) => updateForm('bookingPreferences', { ...form.bookingPreferences, allowSameDay: event.target.checked })}/></label>
      </section>
      <section><h3>Notifications</h3>
        {[
          ['bookingRequests', 'Booking requests'],
          ['messages', 'Customer messages'],
          ['quotations', 'Quotation updates'],
          ['payments', 'Payment updates'],
        ].map(([key, label]) => <label key={key}><span><strong>{label}</strong><small>Receive in-app updates about {label.toLowerCase()}.</small></span><input type="checkbox" checked={form.notificationPreferences?.[key] !== false} onChange={(event) => updateForm('notificationPreferences', { ...form.notificationPreferences, [key]: event.target.checked })}/></label>)}
      </section>
      <footer className="provider-business-form-actions"><button className="button" type="submit" disabled={busy}><Save size={15}/>{busy ? 'Saving…' : 'Save Policies'}</button></footer>
    </form>}

    {businessTab === 'preview' && <section className="provider-business-card provider-business-public-preview">
      <header className="provider-business-card-heading"><div><h2><Eye size={18}/>Public Business Preview</h2><p>This preview uses the business details and images saved to your profile.</p></div></header>
      {cover && <BusinessMedia media={cover} alt="Public business cover" className="provider-business-public-cover"/>}
      <div className="provider-business-public-heading"><BusinessMedia media={logo} alt="Public business logo" className="provider-business-public-logo"/><div><h2>{profile?.businessName || 'Business name not set'}</h2><span>{profile?.businessType || 'Event services'}</span><small>{profile?.serviceLocation || 'Location not set'}</small></div></div>
      <p className="provider-business-public-description">{profile?.description || 'No business description has been added.'}</p>
      <div className="provider-business-public-contact">
        {profile?.phone && <span><Phone size={15}/>{profile.phone}</span>}
        {profile?.email && <span><Mail size={15}/>{profile.email}</span>}
        {profile?.website && <a href={profile.website} target="_blank" rel="noreferrer"><Globe size={15}/>{profile.website}</a>}
        {(profile?.address || profile?.serviceLocation) && <span><MapPin size={15}/>{[profile.address, profile.serviceLocation].filter(Boolean).join(', ')}</span>}
      </div>
      {(profile?.serviceAreas || []).length > 0 && <section className="provider-business-public-areas"><h3>Service Areas</h3><div>{profile.serviceAreas.map((area) => <span key={area}>{area}</span>)}</div></section>}
      <button className="button secondary" type="button" onClick={() => chooseTab('profile')}>Edit Business Profile</button>
    </section>}
  </section>;
}
