import { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  Camera,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Globe2,
  Hash,
  LockKeyhole,
  Mail,
  Palette,
  Phone,
  Save,
  Settings,
  ShieldCheck,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { setLanguage } from './language.js';
import { getTheme, setTheme, useTheme } from './theme.js';
import './adminAccountSettings.css';

const emptyPasswordForm = { current: '', next: '', confirm: '' };
const emptyEmailForm = { email: '', currentPassword: '', otp: '', stage: 'request' };

function errorText(error) {
  return error.response?.data?.error || error.message || 'The request could not be completed.';
}

function formatDateTime(value) {
  if (!value) return 'Not available';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function normalizePhone(value) {
  const compact = String(value || '').trim().replace(/[\s().-]/g, '');
  if (/^0[79]\d{8}$/.test(compact)) return `+251${compact.slice(1)}`;
  if (/^251[79]\d{8}$/.test(compact)) return `+${compact}`;
  return compact;
}

function validPhone(value) {
  const normalized = normalizePhone(value);
  return !normalized || /^\+(?:251[79]\d{8}|(?!251)[1-9]\d{7,14})$/.test(normalized);
}

function validPasswordLength(value) {
  const length = Array.from(value).length;
  const bytes = new TextEncoder().encode(value).length;
  return length >= 12 && length <= 16 && bytes <= 72;
}

function readableValue(value) {
  return String(value || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function SectionCard({ icon: Icon, title, description, className = '', id, sectionRef, children }) {
  return (
    <section id={id} ref={sectionRef} className={`admin-settings-card ${className}`}>
      <header className="admin-settings-card-heading">
        <span className="admin-settings-card-icon"><Icon size={18}/></span>
        <div><h2>{title}</h2><p>{description}</p></div>
      </header>
      {children}
    </section>
  );
}

export default function AdminAccountSettings({ user, onUserChange }) {
  const photoInput = useRef(null);
  const profileSection = useRef(null);
  const securitySection = useRef(null);
  const currentTheme = useTheme();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState({ fullName: '', phone: '' });
  const [savedForm, setSavedForm] = useState({ fullName: '', phone: '' });
  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [savedPhoto, setSavedPhoto] = useState('');
  const [activeSection, setActiveSection] = useState(() => (
    typeof window !== 'undefined' && window.location.hash === '#security' ? 'security' : 'profile'
  ));
  const [passwords, setPasswords] = useState(emptyPasswordForm);
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [emailChange, setEmailChange] = useState(emptyEmailForm);
  const [themeDraft, setThemeDraft] = useState(getTheme);
  const [savedTheme, setSavedTheme] = useState(getTheme);
  const [languageDraft, setLanguageDraft] = useState(user?.preferred_language || 'en');
  const [savedLanguage, setSavedLanguage] = useState(user?.preferred_language || 'en');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (themeDraft === savedTheme) {
      setThemeDraft(currentTheme);
      setSavedTheme(currentTheme);
    }
  }, [currentTheme, savedTheme, themeDraft]);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    setLoading(true);
    setError('');
    setSavedPhoto('');
    Promise.allSettled([
      apiClient.get('/admin/profile'),
      apiClient.get('/admin/profile/photo', { responseType: 'blob' }),
    ]).then(([profileResult, photoResult]) => {
      if (!active) return;
      if (profileResult.status === 'rejected') throw profileResult.reason;
      const profileResponse = profileResult.value;
      const current = profileResponse.data?.data;
      if (!current) throw new Error('The administrator profile response was invalid.');
      const nextForm = {
        fullName: current.full_name || user?.full_name || user?.name || '',
        phone: current.phone || '',
      };
      const currentLanguage = current.preferred_language || user?.preferred_language || 'en';
      setProfile(current);
      setForm(nextForm);
      setSavedForm(nextForm);
      setLanguageDraft(currentLanguage);
      setSavedLanguage(currentLanguage);
      setThemeDraft(getTheme());
      setSavedTheme(getTheme());
      if (photoResult.status === 'fulfilled' && photoResult.value.data?.size > 0) {
        objectUrl = URL.createObjectURL(photoResult.value.data);
        setSavedPhoto(objectUrl);
      } else if (photoResult.status === 'rejected') {
        setError(`Profile details loaded, but the profile image could not be loaded: ${errorText(photoResult.reason)}`);
      }
    }).catch((issue) => {
      if (active) setError(errorText(issue));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [reloadKey, user?.id, user?.profilePhotoVersion]);

  useEffect(() => () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => {
    function syncHash() {
      const section = window.location.hash === '#security' ? 'security' : 'profile';
      setActiveSection(section);
      if (!['#profile', '#security'].includes(window.location.hash)) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
      }
      const target = section === 'security' ? securitySection.current : profileSection.current;
      target?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
    }

    window.addEventListener('hashchange', syncHash);
    if (!window.location.hash) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
    }
    return () => window.removeEventListener('hashchange', syncHash);
  }, []);

  useEffect(() => {
    if (loading || !profile) return undefined;
    const section = window.location.hash === '#security' ? 'security' : 'profile';
    setActiveSection(section);
    if (!['#profile', '#security'].includes(window.location.hash)) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
    }
    const target = section === 'security' ? securitySection.current : profileSection.current;
    const frame = window.requestAnimationFrame(() => target?.scrollIntoView({ behavior: 'auto', block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [loading, profile?.id]);

  const image = photoPreview || savedPhoto;
  const profileDirty = form.fullName !== savedForm.fullName || form.phone !== savedForm.phone;
  const passwordMismatch = Boolean(passwords.confirm && passwords.next !== passwords.confirm);
  const unsavedChanges = profileDirty || Boolean(photo) || themeDraft !== savedTheme
    || languageDraft !== savedLanguage
    || Boolean(passwords.current || passwords.next || passwords.confirm)
    || Boolean(emailChange.email || emailChange.currentPassword || emailChange.otp);

  useEffect(() => {
    if (!unsavedChanges) return undefined;
    const warnBeforeLeaving = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [unsavedChanges]);

  function updateProfileField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setError('');
    setNotice('');
  }

  function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPG, JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Choose an image no larger than 5 MB.');
      return;
    }
    setPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
    setError('');
    setNotice('');
  }

  async function saveProfile(event) {
    event.preventDefault();
    if (saving || loading) return;
    const fullName = form.fullName.trim();
    if (!fullName || fullName.length > 160) {
      setError('Enter a full name between 1 and 160 characters.');
      return;
    }
    if (form.phone.trim().length > 40 || !validPhone(form.phone)) {
      setError('Enter a valid phone number, including a supported Ethiopian format.');
      return;
    }
    if (!profileDirty && !photo) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiClient.patch('/admin/profile', {
        full_name: fullName,
        phone: form.phone.trim() || null,
      });
      if (!response.data?.user) throw new Error('The profile update response was invalid.');
      if (photo) {
        await apiClient.put('/admin/profile/photo', photo, {
          headers: { 'Content-Type': photo.type },
        });
      }
      const nextForm = { fullName, phone: response.data.user.phone || '' };
      setForm(nextForm);
      setSavedForm(nextForm);
      setProfile((current) => ({ ...current, ...response.data.user }));
      setPhoto(null);
      setPhotoPreview('');
      onUserChange?.((current) => ({
        ...current,
        ...response.data.user,
        name: fullName,
        profilePhotoVersion: Date.now(),
      }));
      setNotice('Profile information saved.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function removePhoto() {
    if (saving) return;
    if (photo) {
      setPhoto(null);
      setPhotoPreview('');
      return;
    }
    if (!savedPhoto || !window.confirm('Remove your current profile image?')) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.delete('/admin/profile/photo');
      setSavedPhoto('');
      onUserChange?.((current) => ({ ...current, profilePhotoUrl: '', profilePhotoVersion: Date.now() }));
      setNotice('Profile image removed.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function requestEmailChange(event) {
    event.preventDefault();
    if (saving || emailChange.stage !== 'request') return;
    if (emailChange.email.trim().toLowerCase() === String(profile?.email || '').toLowerCase()) {
      setError('Enter an email address different from your current address.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.post('/admin/profile/email-change', {
        email: emailChange.email.trim(),
        currentPassword: emailChange.currentPassword,
      });
      setEmailChange((current) => ({ ...current, currentPassword: '', stage: 'verify' }));
      setNotice('A verification code was sent to the new email address.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function verifyEmailChange(event) {
    event.preventDefault();
    if (saving || !/^\d{6}$/.test(emailChange.otp)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiClient.post('/admin/profile/email-change/verify', { otp: emailChange.otp });
      const nextEmail = response.data?.data?.email;
      if (typeof nextEmail !== 'string' || !nextEmail) throw new Error('The email verification response was invalid.');
      setProfile((current) => ({ ...current, email: nextEmail }));
      onUserChange?.((current) => ({ ...current, email: nextEmail }));
      setEmailChange(emptyEmailForm);
      setNotice('Email address updated and verified.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (saving) return;
    if (!validPasswordLength(passwords.next)) {
      setError('Your new password must be 12 to 16 characters and no more than 72 UTF-8 bytes.');
      return;
    }
    if (passwords.next === passwords.current) {
      setError('Choose a new password different from your current password.');
      return;
    }
    if (passwords.next !== passwords.confirm) {
      setError('The new password and confirmation do not match.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.post('/admin/profile/password', {
        currentPassword: passwords.current,
        newPassword: passwords.next,
      });
      setPasswords(emptyPasswordForm);
      setNotice('Password changed. Other active sessions were signed out, and this session was renewed.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  function saveDisplayTheme() {
    setTheme(themeDraft);
    setSavedTheme(themeDraft);
    setNotice('Display theme saved.');
    setError('');
  }

  async function saveDisplayLanguage() {
    if (saving || languageDraft === savedLanguage) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiClient.patch('/admin/profile/language', { language: languageDraft });
      if (response.data?.data?.language !== languageDraft) throw new Error('The language preference response was invalid.');
      setLanguage(languageDraft);
      setSavedLanguage(languageDraft);
      setProfile((current) => ({ ...current, preferred_language: languageDraft }));
      onUserChange?.((current) => ({ ...current, preferred_language: languageDraft }));
      setNotice('Language preference saved.');
    } catch (issue) {
      setError(errorText(issue));
    } finally {
      setSaving(false);
    }
  }

  function selectSection(section) {
    setActiveSection(section);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#${section}`);
    const target = section === 'security' ? securitySection.current : profileSection.current;
    target?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
  }

  function togglePasswordVisibility(key) {
    setVisiblePasswords((current) => ({ ...current, [key]: !current[key] }));
  }

  function passwordField(key, label, value, autoComplete, required = true) {
    const visibilityKey = `email-${key}`;
    return (
      <label className="admin-settings-field" key={visibilityKey}>
        <span>{label}</span>
        <span className="admin-settings-password-input">
          <input
            type={visiblePasswords[visibilityKey] ? 'text' : 'password'}
            value={value}
            autoComplete={autoComplete}
            maxLength={key === 'current' ? 256 : 64}
            required={required}
            onChange={(event) => {
              const nextValue = key === 'current'
                ? event.target.value
                : Array.from(event.target.value).slice(0, 16).join('');
              setPasswords((current) => ({ ...current, [key]: nextValue }));
              setError('');
            }}
          />
          <button type="button" onClick={() => togglePasswordVisibility(visibilityKey)} aria-label={visiblePasswords[visibilityKey] ? 'Hide password' : 'Show password'}>
            {visiblePasswords[visibilityKey] ? <EyeOff size={15}/> : <Eye size={15}/>}
          </button>
        </span>
      </label>
    );
  }

  function updateEmailPasswordField() {
    return (
      <label className="admin-settings-field">
        <span>Current password</span>
        <span className="admin-settings-password-input">
          <input
            type={visiblePasswords.emailCurrent ? 'text' : 'password'}
            value={emailChange.currentPassword}
            autoComplete="current-password"
            maxLength={256}
            required
            onChange={(event) => setEmailChange((current) => ({ ...current, currentPassword: event.target.value }))}
          />
          <button type="button" onClick={() => togglePasswordVisibility('emailCurrent')} aria-label={visiblePasswords.emailCurrent ? 'Hide password' : 'Show password'}>
            {visiblePasswords.emailCurrent ? <EyeOff size={15}/> : <Eye size={15}/>}
          </button>
        </span>
      </label>
    );
  }

  return (
    <section className="admin-account-settings">
      <header className="admin-settings-page-heading">
        <div className="admin-settings-title">
          <span className="admin-settings-title-icon"><Settings size={22}/></span>
          <div><h1>Settings</h1><p>Manage your administrator profile and account settings.</p></div>
        </div>
        <nav className="admin-settings-breadcrumb" aria-label="Breadcrumb">
          <span>Admin Dashboard</span><ChevronRight size={13}/><strong>Settings</strong>
        </nav>
      </header>

      <nav className="admin-settings-tabs" aria-label="Settings sections">
        <button type="button" aria-current={activeSection === 'profile' ? 'location' : undefined} aria-controls="profile" className={activeSection === 'profile' ? 'active' : ''} onClick={() => selectSection('profile')}>
          <UserRound size={15}/> Administrator Profile
        </button>
        <button type="button" aria-current={activeSection === 'security' ? 'location' : undefined} aria-controls="security" className={activeSection === 'security' ? 'active' : ''} onClick={() => selectSection('security')}>
          <ShieldCheck size={15}/> Account Security
        </button>
      </nav>

      {error && <div className="alert error admin-settings-alert" role="alert">{error}</div>}
      {notice && <div className="alert success admin-settings-alert" role="status">{notice}</div>}

      {loading ? (
        <div className="admin-settings-loading" role="status">Loading administrator settings…</div>
      ) : !profile ? (
        <div className="admin-settings-loading admin-settings-load-error">
          <span>Administrator settings could not be loaded.</span>
          <button type="button" className="button secondary" onClick={() => setReloadKey((current) => current + 1)}>Try again</button>
        </div>
      ) : (
        <div className="admin-settings-grid">
          <SectionCard
            icon={UserRound}
            title="Administrator Profile"
            description="Manage your personal information, profile image, and account security."
            className="admin-settings-profile-card"
            id="profile"
            sectionRef={profileSection}
          >
            <form className="admin-settings-form" onSubmit={saveProfile}>
              <div className="admin-settings-photo-row">
                <div className="admin-settings-avatar">
                  {image ? <img src={image} alt="Administrator profile"/> : <UserRound size={44}/>}
                  <button type="button" aria-label="Choose profile image" onClick={() => photoInput.current?.click()} disabled={saving}><Camera size={14}/></button>
                </div>
                <div className="admin-settings-photo-controls">
                  <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} hidden/>
                  <div className="admin-settings-photo-actions">
                    <button type="button" className="admin-settings-secondary-button" onClick={() => photoInput.current?.click()} disabled={saving}><Upload size={14}/> Choose Image</button>
                    {(photo || savedPhoto) && <button type="button" className="admin-settings-remove-button" onClick={removePhoto} disabled={saving}><X size={14}/> Remove image</button>}
                  </div>
                  <small>JPG, PNG, or WebP - max 5 MB</small>
                  <small className="admin-settings-photo-name">{photo?.name || 'No file chosen'}</small>
                </div>
              </div>

              <div className="admin-settings-info-banner"><ShieldCheck size={17}/><span>Personal information - Your administrator role and account status are managed separately.</span></div>

              <div className="admin-settings-personal-fields">
                <label className="admin-settings-field">
                  <span>Full name</span>
                  <span className="admin-settings-field-with-icon"><UserRound size={15}/><input value={form.fullName} maxLength={160} autoComplete="name" required onChange={(event) => updateProfileField('fullName', event.target.value)}/></span>
                </label>
                <label className="admin-settings-field">
                  <span>Phone number</span>
                  <span className="admin-settings-field-with-icon"><Phone size={15}/><input type="tel" value={form.phone} placeholder="+251 9XX XXX XXX" maxLength={40} autoComplete="tel" onChange={(event) => updateProfileField('phone', event.target.value)}/></span>
                </label>
                <label className="admin-settings-field">
                  <span>Email address</span>
                  <span className="admin-settings-field-with-icon"><Mail size={15}/><input type="email" value={profile.email || ''} readOnly/></span>
                </label>
              </div>
              <p className="admin-settings-help">To protect your account, your current email stays active until the new address is verified.</p>
              <div className="admin-settings-card-actions">
                <button type="submit" className="admin-settings-primary-button" disabled={saving || (!profileDirty && !photo)}><Save size={15}/>{saving ? 'Saving…' : 'Save Profile'}</button>
                {profileDirty && <button type="button" className="admin-settings-secondary-button" disabled={saving} onClick={() => setForm({ ...savedForm })}>Cancel</button>}
              </div>
            </form>
            <details className="admin-settings-preferences">
              <summary><Palette size={15}/> Display preferences</summary>
              <div className="admin-settings-preferences-grid">
                <label className="admin-settings-field">
                  <span><Palette size={14}/> Color mode</span>
                  <select value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)}>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
                </label>
                <button type="button" className="admin-settings-secondary-button" disabled={themeDraft === savedTheme} onClick={saveDisplayTheme}>Save theme</button>
                <label className="admin-settings-field">
                  <span><Globe2 size={14}/> Language</span>
                  <select value={languageDraft} onChange={(event) => setLanguageDraft(event.target.value)}>
                    <option value="en">English</option>
                    <option value="am">አማርኛ</option>
                  </select>
                </label>
                <button type="button" className="admin-settings-secondary-button" disabled={saving || languageDraft === savedLanguage} onClick={saveDisplayLanguage}>{saving ? 'Saving…' : 'Save language'}</button>
              </div>
            </details>
          </SectionCard>

          <div className="admin-settings-security-column" id="security" ref={securitySection}>
            <SectionCard icon={Mail} title="Update Email" description="Change your email address. Confirm your current password before updating.">
              <form className="admin-settings-form" onSubmit={emailChange.stage === 'request' ? requestEmailChange : verifyEmailChange}>
                {emailChange.stage === 'request' ? (
                  <div className="admin-settings-compact-fields">
                    {updateEmailPasswordField()}
                    <label className="admin-settings-field">
                      <span>New email address</span>
                      <input type="email" autoComplete="email" maxLength={254} value={emailChange.email} required onChange={(event) => setEmailChange((current) => ({ ...current, email: event.target.value }))}/>
                    </label>
                  </div>
                ) : (
                  <>
                    <p className="admin-settings-help">Enter the six-digit verification code sent to <strong>{emailChange.email}</strong>. Your current email remains active until verification succeeds.</p>
                    <label className="admin-settings-field">
                      <span>Verification code</span>
                      <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={emailChange.otp} required onChange={(event) => setEmailChange((current) => ({ ...current, otp: event.target.value.replace(/\D/g, '').slice(0, 6) }))}/>
                    </label>
                  </>
                )}
                <div className="admin-settings-card-actions">
                  <button type="submit" className="admin-settings-blue-button" disabled={saving || (emailChange.stage === 'verify' && emailChange.otp.length !== 6)}>
                    <Mail size={15}/>{saving ? 'Please wait…' : emailChange.stage === 'request' ? 'Update Email' : 'Verify Email'}
                  </button>
                  {emailChange.stage === 'verify' && <button type="button" className="admin-settings-secondary-button" disabled={saving} onClick={() => setEmailChange(emptyEmailForm)}>Cancel</button>}
                </div>
              </form>
            </SectionCard>

            <SectionCard icon={LockKeyhole} title="Change Password" description="Confirm your current password before choosing a new one." className="admin-settings-password-card">
              <form className="admin-settings-form" onSubmit={changePassword}>
                <div className="admin-settings-password-fields">
                  {passwordField('current', 'Current password', passwords.current, 'current-password')}
                  {passwordField('next', 'New password', passwords.next, 'new-password')}
                  {passwordField('confirm', 'Confirm new password', passwords.confirm, 'new-password')}
                </div>
                <p className="admin-settings-help">Use 12 to 16 characters. Any characters are allowed.</p>
                {passwordMismatch && <p className="admin-settings-inline-error" role="status">The new passwords do not match.</p>}
                <div className="admin-settings-card-actions">
                  <button type="submit" className="admin-settings-purple-button" disabled={saving || !passwords.current || !passwords.next || !passwords.confirm || passwordMismatch}>
                    <LockKeyhole size={15}/>{saving ? 'Updating…' : 'Update Password'}
                  </button>
                </div>
              </form>
            </SectionCard>

            <SectionCard icon={ShieldCheck} title="Account Security" description="Read-only account information from your administrator profile." className="admin-settings-security-card">
              <dl className="admin-settings-security-items">
                <div><span className="admin-settings-security-icon"><UserRound size={15}/></span><dt>Role</dt><dd>{readableValue(profile.roles) || 'Not available'}</dd></div>
                <div><span className="admin-settings-security-icon success"><Check size={15}/></span><dt>Status</dt><dd>{readableValue(profile.status) || 'Not available'}</dd></div>
                <div><span className="admin-settings-security-icon blue"><CalendarDays size={15}/></span><dt>Account created</dt><dd>{formatDateTime(profile.created_at)}</dd></div>
                <div><span className="admin-settings-security-icon purple"><Hash size={15}/></span><dt>Account ID</dt><dd>#{profile.id}</dd></div>
              </dl>
              <p className="admin-settings-security-notice"><ShieldCheck size={15}/>Changing your password signs out other active sessions. Your current session is securely renewed.</p>
            </SectionCard>
          </div>
        </div>
      )}
    </section>
  );
}
