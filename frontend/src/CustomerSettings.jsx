import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  Camera,
  Check,
  CircleUserRound,
  Clock3,
  CreditCard,
  Eye,
  EyeOff,
  Globe2,
  ImagePlus,
  KeyRound,
  Link2,
  Mail,
  MapPin,
  Monitor,
  RotateCcw,
  Shield,
  Smartphone,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import AccountEmailChangeForm from './components/account/AccountEmailChangeForm.jsx';
import apiClient from './api/axios.js';
import { buildOAuthStartUrl } from './oauthProviders.js';
import { getPasswordStrength, isSameSettingsObject } from './customerSettingsUtils.js';
import './customerSettings.css';

const TABS = [
  { id: 'profile', label: 'Profile', icon: UserRound },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'preferences', label: 'Preferences', icon: Globe2 },
  { id: 'danger', label: 'Danger Zone', icon: AlertTriangle },
];

const DEFAULT_PROFILE = Object.freeze({
  fullName: '',
  email: '',
  emailVerified: false,
  phone: '',
  city: '',
  bio: '',
  hasAvatar: false,
});
const DEFAULT_NOTIFICATIONS = Object.freeze({
  bookings: Object.freeze({ email: true, inApp: true, sms: false }),
  payments: Object.freeze({ email: true, inApp: true, sms: false }),
  messages: Object.freeze({ email: true, inApp: true, sms: false }),
  announcements: Object.freeze({ email: true, inApp: true, sms: false }),
});
const DEFAULT_PREFERENCES = Object.freeze({
  currency: 'ETB',
  dateFormat: 'MMM d, yyyy',
  timezone: 'Africa/Addis_Ababa',
});
const CATEGORIES = [
  { id: 'bookings', label: 'Bookings', icon: CalendarDays },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'messages', label: 'Messages', icon: Mail },
  { id: 'announcements', label: 'Announcements', icon: Bell },
];
const CHANNELS = [
  { id: 'email', label: 'Email' },
  { id: 'inApp', label: 'In-App' },
  { id: 'sms', label: 'SMS' },
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function dateLabel(value) {
  if (!value) return 'Date unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function displayName(value) {
  return String(value || '')
    .split(/[;,]/, 2)[0]
    .trim() || 'Signed-in browser';
}

function avatarUrl(profile) {
  if (profile?.avatarUrl) return profile.avatarUrl;
  return apiClient.getUri({ url: '/platform/profile/photo' });
}

export default function CustomerSettings({ api, user, onUserChange, initialTab = 'profile' }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [profile, setProfile] = useState(DEFAULT_PROFILE);
  const [profileDraft, setProfileDraft] = useState(DEFAULT_PROFILE);
  const [savedProfile, setSavedProfile] = useState(DEFAULT_PROFILE);
  const [selectedAvatar, setSelectedAvatar] = useState(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [notifications, setNotifications] = useState(clone(DEFAULT_NOTIFICATIONS));
  const [savedNotifications, setSavedNotifications] = useState(clone(DEFAULT_NOTIFICATIONS));
  const [smsSupported, setSmsSupported] = useState(false);
  const [preferences, setPreferences] = useState({ ...DEFAULT_PREFERENCES });
  const [savedPreferences, setSavedPreferences] = useState({ ...DEFAULT_PREFERENCES });
  const [sessions, setSessions] = useState([]);
  const [providers, setProviders] = useState([]);
  const [identities, setIdentities] = useState([]);
  const [password, setPassword] = useState({ currentPassword: '', newPassword: '' });
  const [passwordVisible, setPasswordVisible] = useState({ current: false, next: false });
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingNotifications, setSavingNotifications] = useState(false);
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [feedback, setFeedback] = useState({ error: '', notice: '' });
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteVisible, setDeleteVisible] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const imageInput = useRef(null);
  const cameraInput = useRef(null);
  const avatarPreview = useMemo(() => selectedAvatar ? URL.createObjectURL(selectedAvatar) : '', [selectedAvatar]);
  const profileDirty = !isSameSettingsObject(profileDraft, savedProfile) || Boolean(selectedAvatar) || removeAvatar;
  const notificationsDirty = !isSameSettingsObject(notifications, savedNotifications);
  const preferencesDirty = !isSameSettingsObject(preferences, savedPreferences);
  const passwordStrength = getPasswordStrength(password.newPassword);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => () => {
    if (avatarPreview) URL.revokeObjectURL(avatarPreview);
  }, [avatarPreview]);

  async function loadSettings() {
    setLoading(true);
    setLoadError('');
    setFeedback({ error: '', notice: '' });
    try {
      const [profileResponse, notificationsResponse, preferencesResponse, sessionsResponse] = await Promise.all([
        api('/customer/settings/profile'),
        api('/customer/settings/notifications'),
        api('/customer/settings/preferences'),
        api('/customer/settings/sessions'),
      ]);
      const nextProfile = { ...DEFAULT_PROFILE, ...(profileResponse?.data || {}) };
      const nextNotifications = {
        ...clone(DEFAULT_NOTIFICATIONS),
        ...(notificationsResponse?.data?.preferences || {}),
      };
      const nextPreferences = { ...DEFAULT_PREFERENCES, ...(preferencesResponse?.data || {}) };
      setProfile(nextProfile);
      setProfileDraft(nextProfile);
      setSavedProfile(nextProfile);
      setNotifications(nextNotifications);
      setSavedNotifications(clone(nextNotifications));
      setSmsSupported(notificationsResponse?.data?.smsSupported === true);
      setPreferences(nextPreferences);
      setSavedPreferences(nextPreferences);
      setSessions(Array.isArray(sessionsResponse?.data) ? sessionsResponse.data : []);
    } catch (issue) {
      setLoadError(issue.message || 'Settings could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  useEffect(() => {
    if (activeTab !== 'security') return undefined;
    let active = true;
    Promise.all([
      api('/platform/oauth/providers'),
      api('/platform/oauth/identities'),
    ]).then(([providerResponse, identityResponse]) => {
      if (!active) return;
      setProviders(Array.isArray(providerResponse?.providers) ? providerResponse.providers : []);
      setIdentities(Array.isArray(identityResponse?.identities) ? identityResponse.identities : []);
    }).catch((issue) => {
      if (active) setFeedback({ error: issue.message || 'Connected accounts could not be loaded.', notice: '' });
    });
    return () => { active = false; };
  }, [activeTab, api]);

  function showError(message) {
    setFeedback({ error: message || 'The change could not be saved.', notice: '' });
  }

  function showNotice(message) {
    setFeedback({ error: '', notice: message });
  }

  function cancelProfileChanges() {
    setProfileDraft(savedProfile);
    setSelectedAvatar(null);
    setRemoveAvatar(false);
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (!profileDraft.fullName.trim() || profileDraft.fullName.trim().length < 2) {
      showError('Enter your full name using at least two characters.');
      return;
    }
    setSavingProfile(true);
    setFeedback({ error: '', notice: '' });
    try {
      const response = await api('/customer/settings/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: profileDraft.fullName.trim(),
          phone: profileDraft.phone,
          city: profileDraft.city,
          bio: profileDraft.bio,
        }),
      });
      let nextProfile = { ...profileDraft, ...(response?.data || {}) };
      if (selectedAvatar) {
        await api('/customer/settings/avatar', {
          method: 'POST',
          body: selectedAvatar,
          headers: { 'Content-Type': selectedAvatar.type },
        });
        nextProfile = { ...nextProfile, hasAvatar: true, avatarUrl: null };
      } else if (removeAvatar) {
        await api('/customer/settings/avatar', { method: 'DELETE' });
        nextProfile = { ...nextProfile, hasAvatar: false, avatarUrl: null };
      }
      setProfile(nextProfile);
      setProfileDraft(nextProfile);
      setSavedProfile(nextProfile);
      setSelectedAvatar(null);
      setRemoveAvatar(false);
      onUserChange?.((current) => current ? {
        ...current,
        full_name: nextProfile.fullName,
        name: nextProfile.fullName,
        phone: nextProfile.phone,
      } : current);
      showNotice('Profile changes saved.');
    } catch (issue) {
      showError(issue.message || 'Profile changes could not be saved.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function saveNotifications() {
    setSavingNotifications(true);
    setFeedback({ error: '', notice: '' });
    try {
      const response = await api('/customer/settings/notifications', {
        method: 'PUT',
        body: JSON.stringify({ preferences: notifications }),
      });
      const saved = response?.data?.preferences || notifications;
      setNotifications(saved);
      setSavedNotifications(clone(saved));
      showNotice('Notification preferences saved.');
    } catch (issue) {
      showError(issue.message || 'Notification preferences could not be saved.');
    } finally {
      setSavingNotifications(false);
    }
  }

  async function savePreferences() {
    setSavingPreferences(true);
    setFeedback({ error: '', notice: '' });
    try {
      const response = await api('/customer/settings/preferences', {
        method: 'PUT',
        body: JSON.stringify(preferences),
      });
      const saved = { ...preferences, ...(response?.data || {}) };
      setPreferences(saved);
      setSavedPreferences(saved);
      showNotice('Preferences saved.');
    } catch (issue) {
      showError(issue.message || 'Preferences could not be saved.');
    } finally {
      setSavingPreferences(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (!passwordStrength.valid) {
      showError('Use at least 12 characters with uppercase, lowercase, a number, and a symbol.');
      return;
    }
    setPasswordBusy(true);
    setFeedback({ error: '', notice: '' });
    try {
      const response = await api('/customer/settings/password', {
        method: 'POST',
        body: JSON.stringify(password),
      });
      setPassword({ currentPassword: '', newPassword: '' });
      showNotice(response?.message || 'Password changed. Other sessions have been signed out.');
      try {
        await loadSessions();
      } catch {
        showError('Password changed, but the active sessions list could not be refreshed.');
      }
    } catch (issue) {
      showError(issue.message || 'Password could not be changed.');
    } finally {
      setPasswordBusy(false);
    }
  }

  async function loadSessions() {
    const response = await api('/customer/settings/sessions');
    setSessions(Array.isArray(response?.data) ? response.data : []);
  }

  async function revokeSession(id) {
    setBusyAction(String(id));
    setFeedback({ error: '', notice: '' });
    try {
      await api(`/customer/settings/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadSessions();
      showNotice('Session revoked.');
    } catch (issue) {
      showError(issue.message || 'Session could not be revoked.');
    } finally {
      setBusyAction('');
    }
  }

  async function revokeOtherSessions() {
    setBusyAction('sessions');
    setFeedback({ error: '', notice: '' });
    try {
      await api('/customer/settings/sessions', { method: 'DELETE' });
      await loadSessions();
      showNotice('All other sessions have been revoked.');
    } catch (issue) {
      showError(issue.message || 'Other sessions could not be revoked.');
    } finally {
      setBusyAction('');
    }
  }

  async function unlinkAccount(provider) {
    setBusyAction(provider);
    setFeedback({ error: '', notice: '' });
    try {
      await api(`/platform/oauth/identities/${encodeURIComponent(provider)}`, { method: 'DELETE' });
      setIdentities((current) => current.filter((identity) => identity.provider !== provider));
      showNotice(`${provider === 'google' ? 'Google' : 'Microsoft'} account disconnected.`);
    } catch (issue) {
      showError(issue.message || 'Connected account could not be disconnected.');
    } finally {
      setBusyAction('');
    }
  }

  function connectAccount(provider) {
    try {
      const url = buildOAuthStartUrl(apiClient.defaults.baseURL, provider, 'link');
      window.location.assign(url);
    } catch (issue) {
      showError(issue.message || 'Account linking is unavailable.');
    }
  }

  async function deleteAccount(event) {
    event.preventDefault();
    setDeleteBusy(true);
    setDeleteError('');
    setFeedback({ error: '', notice: '' });
    try {
      await api('/customer/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      window.location.assign('/login?account=deleted');
    } catch (issue) {
      setDeleteError(issue.message || 'Account could not be deleted.');
      setDeleteBusy(false);
    }
  }

  function handleTabKeyDown(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const currentIndex = buttons.indexOf(event.target);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? buttons.length - 1
        : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
    buttons[nextIndex]?.click();
  }

  function changeNotification(category, channel, enabled) {
    setNotifications((current) => ({
      ...current,
      [category]: { ...current[category], [channel]: enabled },
    }));
  }

  const currentPhoto = removeAvatar
    ? ''
    : avatarPreview || (profile.hasAvatar ? avatarUrl(profile) : '');
  const providerById = new Map(providers.map((provider) => [provider.id, provider]));
  const identityByProvider = new Map(identities.map((identity) => [identity.provider, identity]));

  return <section className="customer-workspace customer-settings">
    <header className="customer-settings-hero">
      <div>
        <p className="customer-settings-eyebrow">YOUR ACCOUNT</p>
        <h1>Settings</h1>
        <p>Manage your profile, security and preferences</p>
      </div>
      <div className="customer-settings-slogan" aria-hidden="true">Plan. Book. Celebrate.</div>
      <div className="customer-settings-hero-mark" aria-hidden="true"><span/><span/><span/></div>
    </header>

    <div className="customer-settings-tabs" role="tablist" aria-label="Settings sections" onKeyDown={handleTabKeyDown}>
      {TABS.map(({ id, label, icon: Icon }) => <button
        className={`customer-settings-tab ${activeTab === id ? 'selected' : ''} ${id === 'danger' ? 'danger-tab' : ''}`}
        id={`customer-settings-tab-${id}`}
        key={id}
        type="button"
        role="tab"
        aria-selected={activeTab === id}
        aria-controls={`customer-settings-panel-${id}`}
        onClick={() => { setActiveTab(id); setFeedback({ error: '', notice: '' }); }}
      ><Icon size={16}/>{label}</button>)}
    </div>

    {feedback.error && <div className="alert error customer-settings-feedback" role="alert">{feedback.error}</div>}
    {feedback.notice && <div className="alert success customer-settings-feedback" role="status">{feedback.notice}</div>}

    {loading ? <div className="customer-settings-loading" role="status" aria-label="Loading settings">
      <span/><span/><span/>
    </div> : loadError ? <div className="panel customer-settings-load-error" role="alert">
      <p>{loadError}</p><button className="button secondary" type="button" onClick={() => void loadSettings()}><RotateCcw size={15}/>Retry</button>
    </div> : <>
      <div
        className="customer-settings-panel"
        id={`customer-settings-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`customer-settings-tab-${activeTab}`}
        tabIndex={0}
      >
        {activeTab === 'profile' && <section className="customer-settings-card customer-profile-card" aria-labelledby="customer-profile-heading">
          <div className="customer-settings-card-heading">
            <span className="customer-settings-card-icon"><CircleUserRound size={19}/></span>
            <div><h2 id="customer-profile-heading">Profile Information</h2><p>Update your personal information</p></div>
          </div>
          <div className="customer-account-meta">
            {profile.status && <span>Account status: <strong>{profile.status}</strong></span>}
            {profile.createdAt && <span>Registered: <time dateTime={profile.createdAt}>{dateLabel(profile.createdAt)}</time></span>}
          </div>
          <div className="customer-profile-content">
            <div className="customer-avatar-tools">
              <div className="customer-settings-avatar">
                {currentPhoto ? <img src={currentPhoto} alt={`${profile.fullName || user?.name || 'Your'} profile`} /> : <CircleUserRound size={44}/>}
                {selectedAvatar && <span className="customer-avatar-staged">Preview</span>}
              </div>
              <input ref={imageInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
                  showError('Choose a JPG, PNG or WebP image up to 5 MB.');
                  event.target.value = '';
                  return;
                }
                setSelectedAvatar(file);
                setRemoveAvatar(false);
                setFeedback({ error: '', notice: '' });
                event.target.value = '';
              }}/>
              <input ref={cameraInput} type="file" accept="image/jpeg,image/png,image/webp" capture="user" hidden onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
                  showError('Choose a JPG, PNG or WebP image up to 5 MB.');
                  event.target.value = '';
                  return;
                }
                setSelectedAvatar(file);
                setRemoveAvatar(false);
                setFeedback({ error: '', notice: '' });
                event.target.value = '';
              }}/>
              <button className="button small" type="button" onClick={() => imageInput.current?.click()}><ImagePlus size={14}/>Choose Image</button>
              <button className="button secondary small" type="button" onClick={() => cameraInput.current?.click()}><Camera size={14}/>Take Photo</button>
              {profile.hasAvatar && <button className="button danger-outline small" type="button" onClick={() => {
                setSelectedAvatar(null);
                setRemoveAvatar(true);
              }}><Trash2 size={14}/>Remove</button>}
              {selectedAvatar && <button className="customer-settings-text-button" type="button" onClick={() => setSelectedAvatar(null)}>Discard image</button>}
            </div>
            <div className="customer-profile-form-stack">
              <form className="customer-profile-fields" onSubmit={saveProfile}>
                <label className="field"><span>Full Name <b aria-hidden="true">*</b></span>
                  <input required minLength="2" maxLength="160" autoComplete="name" value={profileDraft.fullName} onChange={(event) => setProfileDraft((current) => ({ ...current, fullName: event.target.value }))}/>
                </label>
                <label className="field"><span>Email Address</span>
                  <div className="customer-settings-email"><input type="email" value={profile.email} readOnly aria-describedby="customer-email-verification"/>
                    <span id="customer-email-verification" className={`customer-email-badge ${profile.emailVerified ? 'verified' : ''}`}>{profile.emailVerified ? <><Check size={12}/>Verified</> : 'Not verified'}</span>
                  </div>
                </label>
                <label className="field"><span>Phone Number</span><input type="tel" maxLength="40" autoComplete="tel" value={profileDraft.phone} onChange={(event) => setProfileDraft((current) => ({ ...current, phone: event.target.value }))}/></label>
                <label className="field"><span>City</span><span className="customer-settings-input-icon"><MapPin size={15}/><input maxLength="120" autoComplete="address-level2" value={profileDraft.city} onChange={(event) => setProfileDraft((current) => ({ ...current, city: event.target.value }))}/></span></label>
                <label className="field"><span>Short Bio</span><textarea maxLength="280" rows="3" value={profileDraft.bio} onChange={(event) => setProfileDraft((current) => ({ ...current, bio: event.target.value }))} placeholder="A little about you…"/></label>
                {profileDirty && <div className="customer-settings-save-bar">
                  <span>Unsaved changes</span>
                  <div><button className="button secondary" type="button" disabled={savingProfile} onClick={cancelProfileChanges}>Cancel</button>
                    <button className="button" type="submit" disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save Changes'}</button></div>
                </div>}
              </form>
              <details className="customer-email-change-details">
                <summary>Change email address</summary>
                <AccountEmailChangeForm
                  email={profile.email}
                  api={api}
                  onEmailChanged={(email) => {
                    setProfile((current) => ({ ...current, email, emailVerified: true }));
                    setProfileDraft((current) => ({ ...current, email }));
                    setSavedProfile((current) => ({ ...current, email }));
                    onUserChange?.((current) => current ? { ...current, email } : current);
                  }}
                />
              </details>
            </div>
          </div>
        </section>}

        {activeTab === 'security' && <div className="customer-security-layout">
          <section className="customer-settings-card">
            <div className="customer-settings-card-heading">
              <span className="customer-settings-card-icon"><KeyRound size={19}/></span>
              <div><h2>Change Password</h2><p>Keep your account secure</p></div>
            </div>
            <form className="customer-settings-form" onSubmit={changePassword}>
              <label className="field"><span>Current Password <b aria-hidden="true">*</b></span>
                <span className="customer-settings-password">
                  <input required autoComplete="current-password" type={passwordVisible.current ? 'text' : 'password'} value={password.currentPassword} onChange={(event) => setPassword((current) => ({ ...current, currentPassword: event.target.value }))}/>
                  <button type="button" aria-label={passwordVisible.current ? 'Hide current password' : 'Show current password'} onClick={() => setPasswordVisible((current) => ({ ...current, current: !current.current }))}>{passwordVisible.current ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
                </span>
              </label>
              <label className="field"><span>New Password <b aria-hidden="true">*</b></span>
                <span className="customer-settings-password">
                  <input required autoComplete="new-password" type={passwordVisible.next ? 'text' : 'password'} minLength="12" maxLength="72" value={password.newPassword} onChange={(event) => setPassword((current) => ({ ...current, newPassword: event.target.value }))}/>
                  <button type="button" aria-label={passwordVisible.next ? 'Hide new password' : 'Show new password'} onClick={() => setPasswordVisible((current) => ({ ...current, next: !current.next }))}>{passwordVisible.next ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
                </span>
              </label>
              <div className={`customer-password-strength strength-state-${passwordStrength.label.toLowerCase()}`} aria-live="polite">
                <span>Password Strength</span>
                <span className="customer-password-meter" aria-label={`${passwordStrength.label} password strength`}><span style={{ width: `${(passwordStrength.score / 6) * 100}%` }}/></span>
                <strong className={`strength-${passwordStrength.label.toLowerCase()}`}>{password.newPassword ? passwordStrength.label : '—'}</strong>
              </div>
              <p className="customer-settings-helper">Use at least 12 characters with uppercase, lowercase, a number and a symbol. Maximum 72 UTF-8 bytes.</p>
              <button className="button" type="submit" disabled={passwordBusy || !password.currentPassword || !passwordStrength.valid}><Shield size={15}/>{passwordBusy ? 'Updating…' : 'Update Password'}</button>
            </form>
          </section>

          <section className="customer-settings-card customer-session-card">
            <div className="customer-settings-card-heading">
              <span className="customer-settings-card-icon"><Monitor size={19}/></span>
              <div><h2>Active Sessions</h2><p>Manage your active sessions</p></div>
            </div>
            {sessions.length ? <ul className="customer-session-list">
              {sessions.map((session) => <li key={session.id}>
                <span className="customer-session-icon">{session.current ? <Monitor size={19}/> : <Smartphone size={19}/>}</span>
                <span className="customer-session-copy"><strong>{displayName(session.device)}{session.current && <span className="customer-current-session">Current</span>}</strong>
                  <small>Signed in {dateLabel(session.createdAt)}</small>
                  <small><Clock3 size={12}/> Expires {dateLabel(session.expiresAt)}</small>
                </span>
                {!session.current && <button className="button danger-outline small" type="button" disabled={Boolean(busyAction)} onClick={() => void revokeSession(session.id)}>{busyAction === session.id ? 'Revoking…' : 'Revoke'}</button>}
              </li>)}
            </ul> : <p className="customer-settings-empty">No active sessions found.</p>}
            <button className="button danger-outline customer-revoke-all" type="button" disabled={Boolean(busyAction) || sessions.filter((session) => !session.current).length === 0} onClick={() => void revokeOtherSessions()}><Trash2 size={14}/>{busyAction === 'sessions' ? 'Revoking…' : 'Revoke All Other Sessions'}</button>
            <div className="customer-connected-accounts">
              <h3><Link2 size={16}/>Connected Accounts</h3>
              {['google', 'microsoft'].map((provider) => {
                const status = providerById.get(provider);
                const identity = identityByProvider.get(provider);
                const configured = status?.configured === true && status?.status === 'configured';
                return <div className="customer-connected-account" key={provider}>
                      <span className={`customer-connected-logo ${provider}`}>{provider === 'google' ? 'G' : 'M'}</span>
                  <span className="customer-connected-copy"><strong>{provider === 'google' ? 'Google' : 'Microsoft'}</strong>{identity?.provider_email && <small>{identity.provider_email}</small>}</span>
                  <span className={`customer-connected-state ${identity ? 'connected' : ''}`}>{identity ? 'Connected' : configured ? 'Not Connected' : 'Not Configured'}</span>
                  {identity ? <button className="button secondary small" type="button" disabled={Boolean(busyAction)} onClick={() => void unlinkAccount(provider)}>{busyAction === provider ? '…' : 'Disconnect'}</button>
                    : <button className="button small" type="button" disabled={!configured || Boolean(busyAction)} title={!configured ? 'This provider is not configured.' : undefined} onClick={() => connectAccount(provider)}>{configured ? 'Connect' : 'Unavailable'}</button>}
                </div>;
              })}
            </div>
          </section>
        </div>}

        {activeTab === 'notifications' && <section className="customer-settings-card customer-notifications-card">
          <div className="customer-settings-card-heading">
            <span className="customer-settings-card-icon"><Bell size={19}/></span>
            <div><h2>Notifications</h2><p>Choose how you want to be notified</p></div>
          </div>
          <div className="customer-notifications-table">
            <div className="customer-notifications-row customer-notifications-head"><span>Category</span>{CHANNELS.map((channel) => <span key={channel.id}>{channel.label}</span>)}</div>
            {CATEGORIES.map(({ id, label, icon: Icon }) => <div className="customer-notifications-row" key={id}>
              <strong><Icon size={16}/>{label}</strong>
              {CHANNELS.map((channel) => <label className={`customer-toggle ${channel.id === 'sms' && !smsSupported ? 'disabled' : ''}`} key={channel.id}>
                <input
                  type="checkbox"
                  checked={notifications[id]?.[channel.id] === true}
                  disabled={channel.id === 'sms' && !smsSupported}
                  aria-label={`${label} notifications by ${channel.label}`}
                  onChange={(event) => changeNotification(id, channel.id, event.target.checked)}
                />
                <span aria-hidden="true"/>
              </label>)}
            </div>)}
          </div>
          {!smsSupported && <p className="customer-settings-helper">SMS notifications are not configured, so SMS options are unavailable.</p>}
          {notificationsDirty && <div className="customer-settings-action-row"><span>Unsaved changes</span><button className="button" type="button" disabled={savingNotifications} onClick={() => void saveNotifications()}>{savingNotifications ? 'Saving…' : 'Save Notifications'}</button></div>}
        </section>}

        {activeTab === 'preferences' && <section className="customer-settings-card customer-preferences-card">
          <div className="customer-settings-card-heading">
            <span className="customer-settings-card-icon"><Globe2 size={19}/></span>
            <div><h2>Preferences</h2><p>Customize your experience</p></div>
          </div>
          <div className="customer-preferences-fields">
            <label className="field"><span><CreditCard size={15}/>Default Currency</span>
              <select value={preferences.currency} onChange={(event) => setPreferences((current) => ({ ...current, currency: event.target.value }))}>
                <option value="ETB">ETB (Ethiopian Birr)</option><option value="USD">USD (US Dollar)</option><option value="EUR">EUR (Euro)</option><option value="GBP">GBP (British Pound)</option>
              </select>
            </label>
            <label className="field"><span><CalendarDays size={15}/>Date Format</span>
              <select value={preferences.dateFormat} onChange={(event) => setPreferences((current) => ({ ...current, dateFormat: event.target.value }))}>
                <option value="MMM d, yyyy">Dec 5, 2026 (MMM d, yyyy)</option><option value="yyyy-MM-dd">2026-12-05 (yyyy-MM-dd)</option><option value="dd/MM/yyyy">05/12/2026 (dd/MM/yyyy)</option><option value="MM/dd/yyyy">12/05/2026 (MM/dd/yyyy)</option>
              </select>
            </label>
            <label className="field"><span><Globe2 size={15}/>Timezone</span>
              <select value={preferences.timezone} onChange={(event) => setPreferences((current) => ({ ...current, timezone: event.target.value }))}>
                <option value="Africa/Addis_Ababa">Africa/Addis Ababa (EAT)</option><option value="UTC">UTC</option><option value="Europe/London">Europe/London</option><option value="America/New_York">America/New York</option>
              </select>
            </label>
          </div>
          {preferencesDirty && <div className="customer-settings-action-row"><span>Unsaved changes</span><button className="button" type="button" disabled={savingPreferences} onClick={() => void savePreferences()}>{savingPreferences ? 'Saving…' : 'Save Preferences'}</button></div>}
        </section>}

        {activeTab === 'danger' && <section className="customer-settings-card customer-danger-card">
          <div className="customer-settings-card-heading">
            <span className="customer-settings-card-icon danger"><AlertTriangle size={19}/></span>
            <div><h2>Danger Zone</h2><p>Irreversible account actions</p></div>
          </div>
          <div className="customer-delete-warning">
            <AlertTriangle size={20}/>
            <div><strong>Delete My Account</strong><p>This permanently disables access to your account. Your profile will be removed from active use, and bookings, payment records, and audit records may be retained where legally required. This action cannot be undone.</p></div>
          </div>
          <button className="button danger-button" type="button" onClick={() => { setDeleteDialogOpen(true); setDeletePassword(''); setDeleteError(''); }}><Trash2 size={15}/>Delete My Account</button>
        </section>}
      </div>
    </>}

    {deleteDialogOpen && <div className="customer-settings-modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !deleteBusy) setDeleteDialogOpen(false);
    }}>
      <form className="customer-settings-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="customer-delete-title" onSubmit={deleteAccount} onKeyDown={(event) => {
        if (event.key === 'Escape' && !deleteBusy) {
          event.preventDefault();
          setDeleteDialogOpen(false);
          return;
        }
        if (event.key === 'Tab') {
          const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}>
        <button className="customer-settings-dialog-close" type="button" aria-label="Close dialog" disabled={deleteBusy} onClick={() => setDeleteDialogOpen(false)}><X size={18}/></button>
        <span className="customer-delete-dialog-icon"><AlertTriangle size={22}/></span>
        <h2 id="customer-delete-title">Delete your account?</h2>
        <p>This action disables your account and signs out all active sessions. Some transaction records may be retained as required by law.</p>
        <label className="field"><span>Enter your password to confirm</span>
          <span className="customer-settings-password">
            <input required autoFocus autoComplete="current-password" type={deleteVisible ? 'text' : 'password'} value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)}/>
            <button type="button" aria-label={deleteVisible ? 'Hide password' : 'Show password'} onClick={() => setDeleteVisible((visible) => !visible)}>{deleteVisible ? <EyeOff size={16}/> : <Eye size={16}/>}</button>
          </span>
        </label>
        {deleteError && <p className="customer-settings-delete-error" role="alert">{deleteError}</p>}
        <div className="customer-settings-dialog-actions">
          <button className="button secondary" type="button" disabled={deleteBusy} onClick={() => setDeleteDialogOpen(false)}>Cancel</button>
          <button className="button danger-button" type="submit" disabled={deleteBusy || !deletePassword}>{deleteBusy ? 'Deleting…' : 'Delete Account'}</button>
        </div>
      </form>
    </div>}
  </section>;
}
