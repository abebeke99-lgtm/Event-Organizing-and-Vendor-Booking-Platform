import { useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  Camera,
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  Globe2,
  Hash,
  LockKeyhole,
  Mail,
  Palette,
  Phone,
  Save,
  Settings,
  ShieldCheck,
  SwitchCamera,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import apiClient from './api/axios.js';
import { setLanguage } from './language.js';
import { getTheme, setTheme, useTheme } from './theme.js';
import PasswordPolicyChecklist from './components/PasswordPolicyChecklist.jsx';
import { usePasswordPolicy } from './usePasswordPolicy.js';
import { getPasswordPolicyChecks } from './passwordPolicy.js';
import {
  cameraFailureMessage,
  captureProfileCameraFrame,
  formatProfilePhotoSize,
  isCameraSecureContext,
  requestProfileCamera,
  stopProfileCamera,
  validateProfilePhotoFile,
} from './profilePhotoCamera.js';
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
  const cameraFallbackInput = useRef(null);
  const cameraVideo = useRef(null);
  const cameraStream = useRef(null);
  const cameraDialog = useRef(null);
  const photoMenuButton = useRef(null);
  const photoMenu = useRef(null);
  const profileSection = useRef(null);
  const profilePhotoSection = useRef(null);
  const securitySection = useRef(null);
  const currentTheme = useTheme();
  const passwordPolicy = usePasswordPolicy();
  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState({ fullName: '', phone: '' });
  const [savedForm, setSavedForm] = useState({ fullName: '', phone: '' });
  const [photo, setPhoto] = useState(null);
  const [photoName, setPhotoName] = useState('');
  const [photoPreview, setPhotoPreview] = useState('');
  const [savedPhoto, setSavedPhoto] = useState('');
  const [photoError, setPhotoError] = useState('');
  const [photoMenuOpen, setPhotoMenuOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState('user');
  const [cameraDeviceCount, setCameraDeviceCount] = useState(1);
  const [cameraMessage, setCameraMessage] = useState('');
  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraReview, setCameraReview] = useState(null);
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

  useEffect(() => () => {
    if (cameraReview?.url) URL.revokeObjectURL(cameraReview.url);
  }, [cameraReview]);

  useEffect(() => {
    if (!cameraOpen || cameraReview) return undefined;
    let active = true;
    const secureContext = isCameraSecureContext();
    if (!secureContext) {
      setCameraReady(false);
      setCameraError(cameraFailureMessage(null, { secureContext: false }));
      setCameraMessage('');
      return undefined;
    }

    setCameraError('');
    setCameraReady(false);
    setCameraMessage('Your browser may ask for camera access. Choose Allow to continue. No audio is requested.');
    requestProfileCamera(navigator.mediaDevices, cameraFacing)
      .then(async (stream) => {
        if (!active) {
          stopProfileCamera(stream);
          return;
        }
        cameraStream.current = stream;
        const video = cameraVideo.current;
        if (!video) throw new Error('The camera preview could not be opened.');
        video.srcObject = stream;
        await video.play();
        if (!active) return;
        setCameraReady(true);
        setCameraMessage('Camera ready. The preview is mirrored; the saved photo will not be.');
        try {
          const devices = await navigator.mediaDevices.enumerateDevices?.();
          if (active && Array.isArray(devices)) {
            setCameraDeviceCount(devices.filter((device) => device.kind === 'videoinput').length);
          }
        } catch {
          if (active) {
            setCameraDeviceCount(1);
            setCameraMessage('Camera ready. Camera switching is unavailable in this browser.');
          }
        }
      })
      .catch((issue) => {
        if (!active) return;
        stopCamera();
        setCameraReady(false);
        setCameraError(issue?.name === 'AbortError'
          ? 'The camera preview was interrupted. Try again, or use Choose Image.'
          : cameraFailureMessage(issue, { secureContext }));
        setCameraMessage('');
      });

    return () => {
      active = false;
      stopCamera();
    };
  }, [cameraOpen, cameraFacing, cameraReview]);

  useEffect(() => {
    if (!cameraOpen) return undefined;
    const previousFocus = document.activeElement;
    const dialog = cameraDialog.current;
    const focusableSelector = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';
    dialog?.querySelector(focusableSelector)?.focus();

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCamera();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = [...dialog.querySelectorAll(focusableSelector)];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === 'hidden') closeCamera();
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const focusTarget = previousFocus?.isConnected ? previousFocus : photoMenuButton.current;
      if (focusTarget?.isConnected) focusTarget.focus();
    };
  }, [cameraOpen]);

  useEffect(() => {
    if (!photoMenuOpen) return undefined;
    const items = [...(photoMenu.current?.querySelectorAll('[role="menuitem"]') || [])];
    items[0]?.focus();

    function handleMenuKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPhotoMenuOpen(false);
        photoMenuButton.current?.focus();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const currentIndex = items.indexOf(document.activeElement);
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = (currentIndex + direction + items.length) % items.length;
      items[nextIndex]?.focus();
    }

    function handleOutsideClick(event) {
      if (!photoMenu.current?.contains(event.target) && !photoMenuButton.current?.contains(event.target)) {
        setPhotoMenuOpen(false);
      }
    }

    document.addEventListener('keydown', handleMenuKeyDown);
    document.addEventListener('pointerdown', handleOutsideClick);
    return () => {
      document.removeEventListener('keydown', handleMenuKeyDown);
      document.removeEventListener('pointerdown', handleOutsideClick);
    };
  }, [photoMenuOpen]);

  useEffect(() => {
    function syncHash() {
      if (window.location.pathname.replace(/\/+$/, '') !== '/admin/account-settings') return;
      const photoRequested = window.location.hash === '#profile-photo';
      const section = window.location.hash === '#security' ? 'security' : 'profile';
      setActiveSection(section);
      if (!['#profile', '#security', '#profile-photo'].includes(window.location.hash)) {
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
      }
      const target = section === 'security'
        ? securitySection.current
        : photoRequested ? profilePhotoSection.current : profileSection.current;
      target?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      });
      if (photoRequested) profilePhotoSection.current?.focus({ preventScroll: true });
    }

    window.addEventListener('hashchange', syncHash);
    window.addEventListener('popstate', syncHash);
    if (!window.location.hash) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
    }
    return () => {
      window.removeEventListener('hashchange', syncHash);
      window.removeEventListener('popstate', syncHash);
    };
  }, []);

  useEffect(() => {
    if (loading || !profile) return undefined;
    const photoRequested = window.location.hash === '#profile-photo';
    const section = window.location.hash === '#security' ? 'security' : 'profile';
    setActiveSection(section);
    if (!['#profile', '#security', '#profile-photo'].includes(window.location.hash)) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#profile`);
    }
    const target = section === 'security'
      ? securitySection.current
      : photoRequested ? profilePhotoSection.current : profileSection.current;
    const frame = window.requestAnimationFrame(() => {
      target?.scrollIntoView({ behavior: 'auto', block: 'start' });
      if (photoRequested) profilePhotoSection.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, profile?.id]);

  const image = photoPreview || savedPhoto;
  const hasSavedPhoto = Boolean(profile?.has_profile_photo || savedPhoto);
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

  useEffect(() => {
    if (!unsavedChanges) return undefined;
    function reportUnsavedChanges(event) {
      if (event.detail?.destination === 'logout') event.detail.hasUnsavedChanges = true;
    }
    window.addEventListener('eventhub-before-app-navigation', reportUnsavedChanges);
    return () => window.removeEventListener('eventhub-before-app-navigation', reportUnsavedChanges);
  }, [unsavedChanges]);

  function updateProfileField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
    setError('');
    setNotice('');
  }

  function stopCamera() {
    const stream = cameraStream.current;
    cameraStream.current = null;
    stopProfileCamera(stream);
    if (cameraVideo.current) cameraVideo.current.srcObject = null;
  }

  function stagePhoto(file, cameraPhoto = false) {
    const validationError = validateProfilePhotoFile(file);
    if (validationError) {
      setPhotoError(validationError);
      return false;
    }
    setPhoto(file);
    setPhotoPreview(URL.createObjectURL(file));
    setPhotoError('');
    setError('');
    setNotice('');
    if (cameraPhoto) setPhotoName('Camera photo');
    else setPhotoName(file.name);
    return true;
  }

  function choosePhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    stagePhoto(file);
  }

  function openCamera() {
    setPhotoMenuOpen(false);
    setCameraFacing('user');
    setCameraDeviceCount(1);
    setCameraReview(null);
    setCameraReady(false);
    setCameraError('');
    setCameraMessage('');
    setPhotoError('');
    const getUserMedia = navigator.mediaDevices?.getUserMedia;
    if (typeof getUserMedia !== 'function') {
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      if (isMobile && cameraFallbackInput.current) {
        cameraFallbackInput.current.click();
        return;
      }
      setCameraError(cameraFailureMessage(
        Object.assign(new Error('Unsupported browser'), { name: 'NotSupportedError' }),
        { secureContext: isCameraSecureContext() },
      ));
    }
    setCameraOpen(true);
  }

  function closeCamera() {
    stopCamera();
    setCameraReady(false);
    setCameraOpen(false);
    setCameraReview(null);
  }

  async function capturePhoto() {
    setCameraError('');
    setCameraReady(false);
    try {
      const blob = await captureProfileCameraFrame(cameraVideo.current);
      const validationError = validateProfilePhotoFile(blob);
      stopCamera();
      if (validationError) {
        setCameraReview({ blob, url: URL.createObjectURL(blob) });
        setCameraError(validationError);
        setCameraMessage('');
        return;
      }
      setCameraReview({ blob, url: URL.createObjectURL(blob) });
      setCameraMessage('');
    } catch (issue) {
      stopCamera();
      setCameraError(issue.message || 'The camera photo could not be created. Use Choose Image instead.');
      setCameraMessage('');
    }
  }

  function acceptCameraPhoto() {
    if (!cameraReview) return;
    const file = new File([cameraReview.blob], 'camera-photo.jpg', {
      type: cameraReview.blob.type,
      lastModified: Date.now(),
    });
    if (stagePhoto(file, true)) closeCamera();
  }

  function cancelPhotoSelection() {
    setPhoto(null);
    setPhotoPreview('');
    setPhotoError('');
    setPhotoName('');
    setNotice('');
  }

  function removePhoto() {
    if (saving || !hasSavedPhoto || !window.confirm('Remove your current profile image?')) return;
    setSaving(true);
    setError('');
    setNotice('');
    apiClient.delete('/admin/profile/photo')
      .then(() => {
        setSavedPhoto('');
        setProfile((current) => ({ ...current, has_profile_photo: false }));
        onUserChange?.((current) => ({ ...current, profilePhotoUrl: '', profilePhotoVersion: Date.now() }));
        setNotice('Profile image removed.');
      })
      .catch((issue) => setError(errorText(issue)))
      .finally(() => setSaving(false));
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
      setProfile((current) => ({
        ...current,
        ...response.data.user,
        ...(photo ? { has_profile_photo: true } : {}),
      }));
      setPhoto(null);
      setPhotoPreview('');
      setPhotoName('');
      setPhotoError('');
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
    if (!passwordPolicy.rules) {
      setError(passwordPolicy.error || 'Password requirements could not be loaded.');
      return;
    }
    const failedPolicyCheck = getPasswordPolicyChecks(passwords.next, passwordPolicy.rules)
      .find((check) => !check.passed);
    if (failedPolicyCheck) {
      setError(`New password requirement not met: ${failedPolicyCheck.label}.`);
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
              <div id="profile-photo" ref={profilePhotoSection} tabIndex={-1} className="admin-settings-photo-row">
                <div className="admin-settings-avatar">
                  {image ? <img src={image} alt="Administrator profile"/> : <UserRound size={44}/>}
                  <button
                    ref={photoMenuButton}
                    type="button"
                    aria-label="Profile photo options"
                    aria-haspopup="menu"
                    aria-expanded={photoMenuOpen}
                    aria-controls="admin-settings-photo-menu"
                    onClick={() => setPhotoMenuOpen((open) => !open)}
                    disabled={saving}
                  >
                    <Camera size={18} aria-hidden="true"/>
                  </button>
                </div>
                {photoMenuOpen && <div id="admin-settings-photo-menu" ref={photoMenu} className="admin-settings-photo-menu" role="menu" aria-label="Profile photo options">
                  <button type="button" role="menuitem" onClick={() => { setPhotoMenuOpen(false); photoInput.current?.click(); }}>
                    <FileImage size={17} aria-hidden="true"/>Choose from files
                  </button>
                  <button type="button" role="menuitem" onClick={openCamera}>
                    <Camera size={17} aria-hidden="true"/>Take photo
                  </button>
                </div>}
                <div className="admin-settings-photo-controls">
                  <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} hidden/>
                  <input ref={cameraFallbackInput} type="file" accept="image/*" capture="user" onChange={choosePhoto} hidden/>
                  <div className="admin-settings-photo-actions">
                    <button type="button" className="admin-settings-secondary-button" onClick={() => photoInput.current?.click()} disabled={saving}>
                      <Upload size={17} aria-hidden="true"/>Choose Image
                    </button>
                    <button type="button" className="admin-settings-secondary-button" onClick={openCamera} disabled={saving} aria-label="Take a photo with your camera">
                      <Camera size={17} aria-hidden="true"/>Take photo
                    </button>
                    {hasSavedPhoto && <button type="button" className="admin-settings-remove-button" onClick={removePhoto} disabled={saving}>
                      <X size={17} aria-hidden="true"/>Remove image
                    </button>}
                    {photo && <button type="button" className="admin-settings-secondary-button" onClick={cancelPhotoSelection} disabled={saving}>
                      Cancel photo
                    </button>}
                  </div>
                  <small>JPG, PNG, or WebP - max 5 MB</small>
                  <small className="admin-settings-photo-name">
                    {photo ? `${photoName || photo.name} · ${formatProfilePhotoSize(photo.size)}`
                      : hasSavedPhoto ? 'Current photo' : 'No file chosen'}
                  </small>
                  {photo && <small className="admin-settings-unsaved-photo" role="status">Unsaved photo</small>}
                  {photoError && <small className="admin-settings-photo-error" role="alert">{photoError}</small>}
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
                <PasswordPolicyChecklist
                  password={passwords.next}
                  rules={passwordPolicy.rules}
                  loading={passwordPolicy.loading}
                  error={passwordPolicy.error}
                />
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
      {cameraOpen && <div className="admin-settings-camera-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeCamera();
      }}>
        <div ref={cameraDialog} className="admin-settings-camera-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-settings-camera-title" aria-describedby="admin-settings-camera-description">
          <div className="admin-settings-camera-heading">
            <div>
              <h2 id="admin-settings-camera-title">{cameraReview ? 'Review photo' : 'Take a profile photo'}</h2>
              <p id="admin-settings-camera-description">Camera access is used only for this photo. Audio is never requested.</p>
            </div>
            <button type="button" className="admin-settings-camera-close" onClick={closeCamera} aria-label="Cancel camera">
              <X size={20} aria-hidden="true"/>
            </button>
          </div>
          {cameraReview ? (
            <img className="admin-settings-camera-preview" src={cameraReview.url} alt="Captured profile photo preview"/>
          ) : (
            <video
              ref={cameraVideo}
              className="admin-settings-camera-preview admin-settings-camera-live"
              muted
              playsInline
              aria-label="Live camera preview"
            />
          )}
          <p className="admin-settings-camera-message" id="admin-settings-camera-status" aria-live="polite" role="status">
            {cameraError || cameraMessage}
          </p>
          <div className="admin-settings-camera-actions">
            {cameraReview ? <>
              <button type="button" className="admin-settings-secondary-button" onClick={() => {
                setCameraReview(null);
                setCameraError('');
                setCameraMessage('Restarting camera preview…');
              }}>
                <Camera size={17} aria-hidden="true"/>Retake
              </button>
              <button type="button" className="admin-settings-primary-button" onClick={acceptCameraPhoto} disabled={Boolean(cameraError)}>
                <Check size={17} aria-hidden="true"/>Use photo
              </button>
            </> : <>
              {cameraDeviceCount > 1 && <button type="button" className="admin-settings-secondary-button" disabled={!cameraReady} onClick={() => {
                setCameraFacing((facing) => facing === 'user' ? 'environment' : 'user');
                setCameraMessage('Switching camera…');
              }}>
                <SwitchCamera size={17} aria-hidden="true"/>Switch camera
              </button>}
              <button type="button" className="admin-settings-primary-button" disabled={!cameraReady} onClick={capturePhoto}>
                <Camera size={17} aria-hidden="true"/>Capture
              </button>
            </>}
            <button type="button" className="admin-settings-secondary-button" onClick={closeCamera}>Cancel</button>
            {cameraError && <button type="button" className="admin-settings-secondary-button" onClick={() => {
              closeCamera();
              photoInput.current?.click();
            }}>
              <Upload size={17} aria-hidden="true"/>Choose Image
            </button>}
          </div>
        </div>
      </div>}
    </section>
  );
}
