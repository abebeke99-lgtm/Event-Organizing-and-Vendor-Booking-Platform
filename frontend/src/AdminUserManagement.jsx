import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarDays, Camera, ChevronDown, ChevronLeft, ChevronRight, Eye, EyeOff, KeyRound, Mail, Pencil, Phone, Plus, Search, Shield, Store, Trash2, Upload, UserRound, Users, BriefcaseBusiness, X } from 'lucide-react';
import apiClient from './api/axios.js';
import { translate, translateText } from './language.js';
import {
  buildUserManagementRequestParams,
  parseUserManagementQuery,
  updateUserManagementQuery,
  validateCreateUserForm,
  validateProfilePhotoFile,
} from './adminUserManagementUtils.js';
import './adminUserManagement.css';

const emptyForm = {
  full_name: '',
  email: '',
  phone: '',
  role_id: '',
  password: '',
  confirm_password: '',
  fid_number: '',
};
const statusOptions = ['active', 'suspended'];
const userFilterStatusOptions = ['pending', ...statusOptions];
const initialPagination = { page: 1, pageSize: 20, total: 0 };

function displayDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

function displayDateTime(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function verificationUnavailableMessage(issue) {
  const missingConfiguration = Array.isArray(issue?.missingConfiguration)
    ? issue.missingConfiguration.filter((name) => /^[A-Z][A-Z0-9_]*$/.test(name))
    : [];
  return missingConfiguration.length
    ? `${translate('adminUserVerificationConfigurationMissing')} ${missingConfiguration.join(', ')}`
    : translate('adminUserVerificationUnavailable');
}

function statusLabel(status, registrationReviewStatus, emailVerified = true) {
  if (registrationReviewStatus === 'pending') return translate('adminUserRegistrationPendingReview');
  if (registrationReviewStatus === 'approved') return translate('adminUserRegistrationApproved');
  if (registrationReviewStatus === 'rejected') return translate('adminUserRegistrationRejected');
  if (status === 'pending') return translate('adminUserStatusPending');
  if (status === 'active' && emailVerified === false) return translate('adminUserEmailVerificationRequired');
  return translate(`adminUserStatus${status.charAt(0).toUpperCase()}${status.slice(1)}`);
}

function displayRoles(roles) {
  return String(roles).split(',').map((role) => {
    const normalized = role.trim().toLowerCase().replace(/[_-]+/g, ' ');
    const mainRole = ['admin', 'administrator', 'super administrator', 'super admin'].includes(normalized)
      ? 'admin'
      : ['organizer', 'event organizer', 'vendor', 'provider'].includes(normalized)
        ? 'provider'
        : ['customer', 'visitor', 'guest'].includes(normalized) ? 'customer' : normalized;
    const key = `adminUserRole${mainRole}`;
    const translated = translate(key);
    return translated === key ? role.trim() : translated;
  }).filter(Boolean).join(', ');
}

function canonicalDashboardRole(user) {
  const roles = String(user?.roles || user?.role || '').split(',').map((role) =>
    role.trim().toLowerCase().replace(/[_-]+/g, ' '));
  if (roles.some((role) => ['admin', 'administrator', 'super administrator', 'super admin'].includes(role))) {
    return 'admin';
  }
  if (roles.some((role) => ['organizer', 'event organizer', 'vendor', 'provider'].includes(role))) {
    return 'provider';
  }
  if (roles.some((role) => ['customer', 'visitor', 'guest'].includes(role))) return 'customer';
  return '';
}

function AvatarBadge({ user }) {
  const [photoUrl, setPhotoUrl] = useState('');
  useEffect(() => {
    if (!user?.has_profile_photo || user.id == null) return undefined;
    let active = true;
    let objectUrl = '';
    apiClient.get(`/admin/users/${user.id}/profile-photo`, { responseType: 'blob' })
      .then(({ data }) => {
        if (!active || !data?.size) return;
        objectUrl = URL.createObjectURL(data);
        setPhotoUrl(objectUrl);
      })
      .catch(() => {
        if (active) setPhotoUrl('');
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [user?.has_profile_photo, user?.id]);
  const initials = String(user.full_name || user.email || 'U')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();
  return React.createElement('span', { className: 'um-avatar-badge' },
    photoUrl
      ? React.createElement('img', { src: photoUrl, alt: '', loading: 'lazy' })
      : initials,
  );
}

function UserRowActions({
  user,
  busy,
  currentAdminId,
  onView,
  onEdit,
  onChangeRole,
  onSuspend,
  onResetPassword,
  onResendVerification,
  onDelete,
  onReviewRegistration,
}) {
  const isAdmin = user.roles?.toLowerCase().includes('admin');
  const pendingRegistration = user.registration_review_status === 'pending';
  const rejectedRegistration = user.registration_review_status === 'rejected';
  return React.createElement('div', { className: 'um-row-actions' },
    React.createElement('button', {
      type: 'button', title: translate('adminUserViewDetails'),
      'aria-label': `View ${user.full_name}`, disabled: busy,
      onClick: () => onView(user)
    }, React.createElement(Eye, { size: 15 })),
    React.createElement('button', {
      type: 'button', title: 'Edit user information',
      'aria-label': `Edit ${user.full_name}`, disabled: busy,
      onClick: () => onEdit(user)
    }, React.createElement(Pencil, { size: 15 })),
    React.createElement('button', {
      type: 'button', title: isAdmin ? 'Administrator role changes are restricted' : 'Change role',
      'aria-label': `Change role for ${user.full_name}`, disabled: busy || isAdmin,
      onClick: () => onChangeRole(user)
    }, React.createElement(Shield, { size: 15 })),
    user.email_verified === false && React.createElement('button', {
      type: 'button',
      className: 'um-resend-email-button',
      title: translate('adminUserResendInvitation'),
      'aria-label': `${translate('adminUserResendInvitation')} ${user.full_name}`,
      disabled: busy,
      onClick: () => onResendVerification(user),
    }, React.createElement(Mail, { size: 14 }), translate('adminUserResendInvitation')),
    pendingRegistration && React.createElement(React.Fragment, null,
      React.createElement('button', {
        type: 'button',
        title: translate('adminUserApproveRegistration'),
        'aria-label': `${translate('adminUserApproveRegistration')} ${user.full_name}`,
        disabled: busy,
        onClick: () => onReviewRegistration(user, 'approved'),
      }, React.createElement(Check, { size: 15 })),
      React.createElement('button', {
        type: 'button',
        title: translate('adminUserRejectRegistration'),
        'aria-label': `${translate('adminUserRejectRegistration')} ${user.full_name}`,
        disabled: busy,
        onClick: () => onReviewRegistration(user, 'rejected'),
      }, React.createElement(X, { size: 15 })),
    ),
    !pendingRegistration && !rejectedRegistration && React.createElement('button', {
      type: 'button',
      title: user.status === 'suspended' ? 'Reactivate account' : 'Deactivate account',
      'aria-label': `${user.status === 'suspended' ? 'Reactivate' : 'Deactivate'} account ${user.full_name}`,
      disabled: busy || (Number(user.id) === Number(currentAdminId) && user.status === 'active'),
      onClick: () => onSuspend(user)
    }, React.createElement(UserRound, { size: 15 })),
    React.createElement('button', {
      type: 'button', title: 'Initiate secure password reset',
      'aria-label': `Reset password for ${user.full_name}`, disabled: busy,
      onClick: () => onResetPassword(user)
    }, React.createElement(KeyRound, { size: 15 })),
    !isAdmin && React.createElement('button', {
      type: 'button', title: 'Remove user',
      'aria-label': `Delete account for ${user.full_name}`, disabled: busy,
      onClick: () => {
        if (typeof onDelete === 'function') onDelete(user);
        else console.error('onDelete callback is missing or invalid');
      }
    }, React.createElement(Trash2, { size: 15 }))
  );
}

function SummaryCard({ title, count, icon, tone, loading, unavailable }) {
  return React.createElement('div', { className: `um-summary-card is-${tone}` },
    React.createElement('div', { className: 'um-summary-card-icon' }, icon),
    React.createElement('div', { className: 'um-summary-card-info' },
      React.createElement('p', { className: 'um-summary-card-title' }, title),
      loading
        ? React.createElement('span', { className: 'um-summary-skeleton', 'aria-label': 'Loading user count' })
        : React.createElement('p', { className: 'um-summary-card-count' },
          unavailable ? '—' : Number(count || 0).toLocaleString()),
    )
  );
}

function SkeletonRow() {
  return React.createElement('tr', { className: 'um-skeleton-row' },
    React.createElement('td', { colSpan: 7, className: 'um-skeleton-cell' },
      React.createElement('div', { className: 'um-skeleton-cell-inner', colSpan: 10, style: { width: '50%' } }),
      React.createElement('div', { className: 'um-skeleton-cell-inner', style: { width: '30%' } }),
      React.createElement('div', { className: 'um-skeleton-cell-inner', style: { width: '20%' } })
    )
  );
}

function ErrorCard({ message, onRetry }) {
  return React.createElement('div', { className: 'um-error-card', role: 'alert' },
    React.createElement('p', { className: 'um-error-message' }, message),
    React.createElement('button', { className: 'um-retry-button', onClick: onRetry, 'aria-label': 'Retry' },
      translate('adminUserRetry')
    )
  );
}

function UserDetailsModal({
  user,
  activity,
  dashboard,
  detailsLoading,
  detailsError,
  dashboardLoading,
  dashboardError,
  onClose,
}) {
  const role = canonicalDashboardRole(user);
  const dashboardSummary = dashboard?.summary || {};
  const metrics = role === 'provider'
    ? [
      ['adminUserDashboardServices', dashboardSummary.services],
      ['adminUserDashboardEvents', dashboardSummary.events],
      ['adminUserDashboardBookings', dashboardSummary.bookings],
      ['adminUserDashboardNotifications', dashboardSummary.unreadNotifications],
      ['adminUserDashboardReviews', dashboardSummary.reviews],
      ['adminUserDashboardEarnings', dashboardSummary.earnings],
    ].filter(([, value]) => value !== undefined)
    : [
      ['adminUserDashboardEvents', dashboardSummary.events],
      ['adminUserDashboardBookings', dashboardSummary.bookings],
      ['adminUserDashboardNotifications', dashboardSummary.unreadNotifications],
    ];

  return React.createElement('div', {
    className: 'um-backdrop',
    role: 'presentation',
    onMouseDown: (event) => {
      if (event.target === event.currentTarget) onClose();
    },
  },
  React.createElement('section', {
    className: 'um-modal um-details-modal',
    role: 'dialog',
    'aria-modal': true,
    'aria-labelledby': 'um-user-details-title',
  },
  React.createElement('div', { className: 'um-modal-heading' },
    React.createElement('div', null,
      React.createElement('p', { className: 'eyebrow' }, translate('adminUserAccountOverview')),
      React.createElement('h3', { id: 'um-user-details-title' }, user?.full_name || user?.email || '—'),
    ),
    React.createElement('button', {
      type: 'button',
      className: 'um-icon-button',
      onClick: onClose,
      'aria-label': translate('adminUserCloseDetails'),
    }, React.createElement(X, { size: 17 })),
  ),
  detailsError && React.createElement('div', { className: 'alert error', role: 'alert' }, detailsError),
  detailsLoading
    ? React.createElement('div', { className: 'um-loading', 'aria-live': 'polite' },
      React.createElement('span', { className: 'um-spinner', 'aria-hidden': true }),
      translate('adminUserLoadingActivity'))
    : React.createElement(React.Fragment, null,
      React.createElement('div', { className: 'um-detail-grid' },
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserId')),
          React.createElement('strong', null, user?.id ?? '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserEmailAddress')),
          React.createElement('strong', null, user?.email || '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserPhoneNumber')),
          React.createElement('strong', null, user?.phone || '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserRole')),
          React.createElement('strong', null, displayRoles(user?.roles || role))),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserAccountStatus')),
          React.createElement('strong', null, user?.status
            ? statusLabel(user.status, user.registration_review_status, user.email_verified)
            : '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserEmailVerification')),
          React.createElement('strong', null, user?.email_verified === true
            ? translate('adminUserEmailVerified')
            : user?.email_verified === false
              ? translate('adminUserEmailUnverified')
              : '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserRegistrationReviewFilter')),
          React.createElement('strong', null, user?.registration_review_status
            ? translate(`adminUserRegistration${user.registration_review_status.charAt(0).toUpperCase()}${user.registration_review_status.slice(1)}`)
            : '—')),
        React.createElement('div', null,
          React.createElement('span', null, translate('adminUserRegistered')),
          React.createElement('strong', null, displayDateTime(user?.created_at))),
      ),
      React.createElement('section', { className: 'um-detail-section' },
        React.createElement('h4', null, translate('adminUserDashboardReadOnly')),
        dashboardLoading
          ? React.createElement('div', { className: 'um-loading', 'aria-live': 'polite' },
            React.createElement('span', { className: 'um-spinner', 'aria-hidden': true }),
            translate('adminUserDashboardLoading'))
          : dashboardError
            ? React.createElement('div', { className: 'alert error', role: 'alert' }, dashboardError)
            : dashboard
              ? React.createElement('div', { className: 'um-detail-grid' },
                dashboard.providerProfile?.business_name && React.createElement('div', null,
                  React.createElement('span', null, translate('adminUserBusinessName')),
                  React.createElement('strong', null, dashboard.providerProfile.business_name)),
                dashboard.providerProfile?.verification_status && React.createElement('div', null,
                  React.createElement('span', null, translate('adminUserVerificationStatus')),
                  React.createElement('strong', null, dashboard.providerProfile.verification_status)),
                metrics.map(([label, value]) => React.createElement('div', { key: label },
                  React.createElement('span', null, translate(label)),
                  React.createElement('strong', null, value ?? 0))),
              )
              : React.createElement('p', { className: 'um-empty' },
                translate('adminUserDashboardNotAvailable')),
      ),
      React.createElement('section', { className: 'um-detail-section' },
        React.createElement('h4', null, translate('adminUserAdministrativeActivity')),
        activity?.length
          ? React.createElement('div', { className: 'um-activity-list' },
            activity.map((entry) => React.createElement('article', { key: entry.id },
              React.createElement('span', { className: 'um-activity-dot' }),
              React.createElement('div', null,
                React.createElement('strong', null, entry.action),
                React.createElement('span', null, displayDateTime(entry.created_at)),
              ),
            )),
          )
          : React.createElement('p', { className: 'um-empty' }, translate('adminUserNoActivity')),
      ),
      React.createElement('div', { className: 'um-modal-actions' },
        React.createElement('button', { type: 'button', className: 'button secondary', onClick: onClose },
          translate('adminUserCloseDetails')),
      ),
    ),
  ));
}

function UserModal({
  modal,
  form,
  formErrors,
  roles,
  rolesLoading,
  rolesError,
  loadRoles,
  busy,
  uploadProgress,
  setFormErrors,
  updateForm,
  onSubmit,
  onClose,
}) {
  const isCreate = modal.type === 'create';
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);
  const photoInputRef = useRef(null);
  const cameraVideoRef = useRef(null);
  const mountedRef = useRef(true);
  const [cameraStream, setCameraStream] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [touchedFields, setTouchedFields] = useState({});
  const [roleChangedByUser, setRoleChangedByUser] = useState(false);
  const dialogRef = useRef(null);
  const closeModalRef = useRef(null);
  const initialFormRef = useRef({ ...form });
  const photoPreview = form._profilePhotoPreview || '';
  useEffect(() => () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  }, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (photoPreview.startsWith('blob:')) return () => URL.revokeObjectURL(photoPreview);
    return undefined;
  }, [photoPreview]);
  useEffect(() => {
    if (!cameraStream || !cameraVideoRef.current) return undefined;
    const video = cameraVideoRef.current;
    video.srcObject = cameraStream;
    video.play().catch((issue) => {
      if (issue?.name === 'AbortError' || !mountedRef.current) return;
      setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraUnavailable') }));
    });
    return () => {
      cameraStream.getTracks().forEach((track) => track.stop());
      if (video.srcObject === cameraStream) video.srcObject = null;
    };
  }, [cameraStream, setFormErrors]);
  useEffect(() => {
    if (isCreate && !roleChangedByUser && !touchedFields.role_id) {
      initialFormRef.current.role_id = form.role_id;
    }
  }, [form.role_id, isCreate, roleChangedByUser, touchedFields.role_id]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const previouslyFocused = document.activeElement;
    dialog.querySelector('.um-modal-close')?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModalRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll(
        'button:not([disabled]), input:not([disabled]):not([type="file"]), select:not([disabled])',
      )];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  function setProfilePhoto(file) {
    if (!file) return;
    const validationMessage = validateProfilePhotoFile(file, translate);
    if (validationMessage) {
      setFormErrors((current) => ({ ...current, _upload: validationMessage }));
      return;
    }
    const preview = URL.createObjectURL(file);
    updateForm('_profilePhotoFile', file);
    updateForm('_profilePhotoPreview', preview);
    setFormErrors((current) => ({ ...current, _upload: '' }));
    setCameraStream(null);
  }

  async function openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraUnavailable') }));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user' },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      setFormErrors((current) => ({ ...current, _upload: '' }));
      setCameraStream(stream);
    } catch {
      if (!mountedRef.current) return;
      setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraPermissionDenied') }));
    }
  }

  function captureCameraPhoto() {
    const video = cameraVideoRef.current;
    if (!video?.videoWidth || !video?.videoHeight) {
      setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraUnavailable') }));
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraUnavailable') }));
      return;
    }
    context.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!mountedRef.current) return;
      if (!blob) {
        setFormErrors((current) => ({ ...current, _upload: translate('adminUserCameraUnavailable') }));
        return;
      }
      setProfilePhoto(new File([blob], 'eventhub-profile-photo.jpg', { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.9);
  }

  function removeProfilePhoto() {
    updateForm('_profilePhotoFile', null);
    updateForm('_profilePhotoPreview', '');
    setFormErrors((current) => ({ ...current, _upload: '' }));
    setCameraStream(null);
  }

  function closeModal() {
    if (busy || closing || closeTimer.current) return;
    if (!isCreate) {
      onClose();
      return;
    }
    const hasUnsavedChanges = Object.keys(emptyForm).some((field) => {
      if (field === 'role_id') {
        return roleChangedByUser
          && String(form[field] || '') !== String(initialFormRef.current[field] || '');
      }
      return String(form[field] || '') !== String(initialFormRef.current[field] || '');
    }) || Boolean(form._profilePhotoFile);
    if (hasUnsavedChanges && !window.confirm(translate('adminUserDiscardChangesConfirm'))) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(onClose, 160);
  }
  closeModalRef.current = closeModal;

  function validateField(name, value = form[name]) {
    const errors = validateCreateUserForm(
      { ...form, [name]: value },
      translate,
      roles.map((role) => role.id),
    );
    setFormErrors((current) => {
      const next = { ...current };
      if (errors[name]) next[name] = errors[name];
      else delete next[name];
      return next;
    });
  }

  function updateField(name, value) {
    updateForm(name, value);
    if (touchedFields[name] || formErrors[name]) {
      setTouchedFields((current) => ({ ...current, [name]: true }));
      validateField(name, value);
    }
    if (name === 'password' && form.confirm_password) {
      const errors = validateCreateUserForm(
        { ...form, password: value },
        translate,
        roles.map((role) => role.id),
      );
      setFormErrors((current) => {
        const next = { ...current };
        if (errors.confirm_password) next.confirm_password = errors.confirm_password;
        else delete next.confirm_password;
        return next;
      });
    }
    if (name === 'confirm_password' && value) {
      setFormErrors((current) => {
        const next = { ...current };
        if (value !== form.password) next.confirm_password = translate('adminUserPasswordMismatch');
        else delete next.confirm_password;
        return next;
      });
    }
  }

  const formField = (name, label, options = {}) => {
    const { icon: FieldIcon, ...inputOptions } = options;
    const input = React.createElement('input', {
      id: `um-${name}`,
      name,
      value: form[name] || '',
      onChange: (event) => {
        if (isCreate) updateField(name, event.target.value);
        else updateForm(name, event.target.value);
      },
      onBlur: isCreate ? () => {
        setTouchedFields((current) => ({ ...current, [name]: true }));
        validateField(name);
      } : undefined,
      'aria-invalid': Boolean(formErrors[name]),
      'aria-describedby': formErrors[name]
        ? `um-error-${name}`
        : name === 'confirm_password' && form.confirm_password && form.confirm_password === form.password
          ? 'um-password-match'
          : undefined,
      ...inputOptions,
    });
    return React.createElement('label', { className: 'um-form-field', htmlFor: `um-${name}` },
      React.createElement('span', null, label),
      FieldIcon
        ? React.createElement('span', { className: 'um-input-icon-wrap' },
          React.createElement(FieldIcon, { size: 15, 'aria-hidden': true }),
          input,
        )
        : input,
      formErrors[name] && React.createElement('small', { id: `um-error-${name}`, className: 'um-field-error' }, formErrors[name]),
    );
  };
  return React.createElement('div', {
    className: isCreate
      ? `um-backdrop um-create-backdrop${closing ? ' is-closing' : ''}`
      : 'um-backdrop',
    role: 'presentation',
  },
    React.createElement('section', {
      className: isCreate
        ? `um-modal um-create-modal${closing ? ' is-closing' : ''}`
        : 'um-modal',
      ref: dialogRef,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'um-user-modal-title',
      'aria-busy': busy,
    },
      React.createElement('div', { className: 'um-modal-header' },
        isCreate
          ? React.createElement('div', { className: 'um-modal-title-group' },
            React.createElement('span', { className: 'um-create-title-icon', 'aria-hidden': true },
              React.createElement(UserRound, { size: 18 }),
            ),
            React.createElement('div', null,
              React.createElement('h3', { id: 'um-user-modal-title' }, translate('adminUserCreateAccount')),
              React.createElement('p', null, translate('adminUserCreateSubtitle')),
            ),
          )
          : React.createElement('h3', { id: 'um-user-modal-title' }, translate('adminUserEditInformation')),
        React.createElement('button', {
          type: 'button',
          className: 'um-modal-close',
          onClick: closeModal,
          disabled: busy,
          'aria-label': translate('adminUserCloseDialog'),
        }, React.createElement(X, { size: 18, 'aria-hidden': true })),
      ),
      React.createElement('form', {
        className: `um-modal-form${isCreate ? ' um-create-form' : ''}`,
        onSubmit,
        noValidate: isCreate,
      },
        isCreate && React.createElement(React.Fragment, null,
          React.createElement('div', { className: 'um-profile-photo-uploader' },
            React.createElement('div', { className: 'um-profile-photo-avatar' },
              photoPreview
                ? React.createElement('img', { src: photoPreview, alt: translate('adminUserPhotoPreview') })
                : React.createElement(UserRound, { size: 24, 'aria-hidden': true }),
            ),
            React.createElement('div', { className: 'um-profile-photo-controls' },
              React.createElement('strong', null, translate('adminUserProfilePhoto')),
              React.createElement('span', null, translate('adminUserPhotoRequirements')),
              React.createElement('input', {
                id: 'um-profile-photo',
                name: 'profilePhoto',
                ref: photoInputRef,
                type: 'file',
                accept: 'image/jpeg,image/png,image/webp',
                className: 'um-profile-photo-input',
                'aria-label': translate('adminUserChoosePhoto'),
                onChange: (event) => {
                  setProfilePhoto(event.target.files?.[0]);
                  event.target.value = '';
                },
              }),
              React.createElement('div', { className: 'um-profile-photo-actions' },
                React.createElement('button', {
                  type: 'button',
                  className: 'um-profile-photo-button',
                  onClick: () => photoInputRef.current?.click(),
                  disabled: busy,
                }, React.createElement(Upload, { size: 15 }), translate(photoPreview ? 'adminUserChangePhoto' : 'adminUserChoosePhoto')),
                React.createElement('button', {
                  type: 'button',
                  className: 'um-profile-photo-button',
                  onClick: () => void openCamera(),
                  disabled: busy || Boolean(cameraStream),
                }, React.createElement(Camera, { size: 15 }), translate('adminUserCamera')),
                photoPreview && React.createElement('button', {
                  type: 'button',
                  className: 'um-profile-photo-button um-profile-photo-button-remove',
                  onClick: removeProfilePhoto,
                  disabled: busy,
                }, translate('adminUserRemovePhoto')),
              ),
            ),
          ),
          cameraStream && React.createElement('div', { className: 'um-camera-capture' },
            React.createElement('video', {
              ref: cameraVideoRef,
              autoPlay: true,
              playsInline: true,
              muted: true,
              'aria-label': translate('adminUserCameraPreview'),
            }),
            React.createElement('div', { className: 'um-profile-photo-actions' },
              React.createElement('button', {
                type: 'button',
                className: 'um-profile-photo-button um-profile-photo-button-primary',
                onClick: captureCameraPhoto,
                disabled: busy,
              }, React.createElement(Camera, { size: 15 }), translate('adminUserCapturePhoto')),
              React.createElement('button', {
                type: 'button',
                className: 'um-profile-photo-button',
                onClick: () => setCameraStream(null),
                disabled: busy,
              }, translate('adminUserCancelCamera')),
            ),
          ),
          formErrors._upload && React.createElement('small', {
            className: 'um-field-error um-photo-error',
            role: 'alert',
          }, formErrors._upload),
          busy && form._profilePhotoFile && React.createElement('div', {
            className: 'um-photo-progress',
            role: 'progressbar',
            'aria-label': translate('adminUserPhotoUploading'),
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': uploadProgress || 0,
          },
            React.createElement('span', { style: { width: `${uploadProgress || 0}%` } }),
            React.createElement('small', null, `${uploadProgress || 0}%`),
          ),
        ),
        formField('full_name', `${translate('adminUserFullName')} *`, {
          ...(isCreate ? { icon: UserRound } : {}),
          required: true,
          maxLength: 160,
          autoComplete: 'name',
          placeholder: translate('adminUserFullNamePlaceholder'),
        }),
        formField('email', `${translate('adminUserEmailAddress')} *`, {
          ...(isCreate ? { icon: Mail } : {}),
          required: true,
          maxLength: 254,
          type: 'email',
          autoComplete: 'off',
          disabled: !isCreate,
          placeholder: translate('adminUserEmailPlaceholder'),
        }),
        formField('phone', `${translate('adminUserPhoneNumber')} (${translate('adminUserOptional')})`, {
          ...(isCreate ? { icon: Phone } : {}),
          maxLength: 40,
          type: 'tel',
          autoComplete: 'tel',
          placeholder: translate('adminUserPhonePlaceholder'),
        }),
        isCreate && React.createElement(React.Fragment, null,
          React.createElement('label', { className: 'um-form-field', htmlFor: 'um-role_id' },
            React.createElement('span', null, `${translate('adminUserRole')} *`),
            rolesError && React.createElement('small', { className: 'um-field-error', role: 'alert' }, rolesError),
            rolesError && React.createElement('button', { type: 'button', className: 'um-retry-button', onClick: loadRoles, disabled: rolesLoading }, translate('adminUserRetry')),
            React.createElement('span', { className: 'um-select-wrap' },
              React.createElement(UserRound, { className: 'um-select-leading-icon', size: 15, 'aria-hidden': true }),
              React.createElement('select', {
                id: 'um-role_id',
                name: 'role_id',
                value: form.role_id,
                disabled: rolesLoading,
                required: true,
                onChange: (event) => {
                  if (event.target.value !== form.role_id) setRoleChangedByUser(true);
                  updateField('role_id', event.target.value);
                },
                onBlur: () => {
                  setTouchedFields((current) => ({ ...current, role_id: true }));
                  validateField('role_id');
                },
                'aria-invalid': Boolean(formErrors.role_id),
                'aria-describedby': formErrors.role_id ? 'um-error-role_id' : undefined,
              },
                React.createElement('option', { value: '' }, translate(rolesLoading ? 'adminUserLoadingRoles' : 'adminUserChooseRole')),
                roles.map((role) => React.createElement('option', {
                  key: role.id,
                  value: role.id,
                }, displayRoles(role.name))),
              ),
              React.createElement(ChevronDown, { size: 16, 'aria-hidden': true }),
            ),
            formErrors.role_id && React.createElement('small', {
              id: 'um-error-role_id',
              className: 'um-field-error',
              role: 'alert',
            }, formErrors.role_id),
          ),
          React.createElement('label', { className: 'um-form-field', htmlFor: 'um-password' },
            React.createElement('span', null, `${translate('adminUserPassword')} *`),
            React.createElement('div', { className: 'um-password-input' },
              React.createElement(KeyRound, { className: 'um-password-leading-icon', size: 15, 'aria-hidden': true }),
              React.createElement('input', {
                id: 'um-password',
                name: 'password',
                type: showPassword ? 'text' : 'password',
                value: form.password || '',
                onChange: (event) => updateField('password', event.target.value),
                onBlur: () => {
                  setTouchedFields((current) => ({ ...current, password: true }));
                  validateField('password');
                },
                required: true,
                minLength: 8,
                maxLength: 128,
                autoComplete: 'new-password',
                'aria-invalid': Boolean(formErrors.password),
                'aria-describedby': formErrors.password
                  ? 'um-password-requirements um-error-password'
                  : 'um-password-requirements',
              }),
              React.createElement('button', {
                type: 'button',
                className: 'um-password-toggle',
                onClick: () => setShowPassword((current) => !current),
                'aria-label': translate(showPassword ? 'adminUserHidePassword' : 'adminUserShowPassword'),
                'aria-pressed': showPassword,
              }, React.createElement(showPassword ? EyeOff : Eye, { size: 17, 'aria-hidden': true })),
            ),
            React.createElement('small', { id: 'um-password-requirements', className: 'um-password-hint' },
              translate('adminUserPasswordRequirements')),
            formErrors.password && React.createElement('small', {
              id: 'um-error-password',
              className: 'um-field-error',
              role: 'alert',
            }, formErrors.password),
          ),
          React.createElement('div', { className: 'um-confirm-password-field' },
            formField('confirm_password', `${translate('adminUserConfirmPassword')} *`, {
              icon: KeyRound,
              required: true,
              minLength: 8,
              maxLength: 128,
              type: 'password',
              autoComplete: 'new-password',
            }),
            form.confirm_password && form.confirm_password === form.password && React.createElement('small', {
              id: 'um-password-match',
              className: 'um-password-match',
              role: 'status',
            }, translate('adminUserPasswordsMatch')),
          ),
          formField('fid_number', `${translate('adminUserFidNumber')} (${translate('adminUserOptional')})`, {
            maxLength: 120,
            inputMode: 'numeric',
            pattern: '[0-9]*',
          }),
          React.createElement('div', { className: 'um-invitation-policy', role: 'note' },
            React.createElement(Shield, { size: 15, 'aria-hidden': true }),
            React.createElement('span', null, translate('adminUserAdminCreatedAccountPolicy')),
          ),
        ),
        React.createElement('div', { className: 'um-modal-actions' },
          React.createElement('button', {
            type: 'button',
            className: 'um-modal-action-button um-modal-action-secondary',
            onClick: closeModal,
            disabled: busy,
          }, translate('adminUserCancel')),
          React.createElement('button', {
            type: 'submit',
            className: 'um-modal-action-button um-modal-action-primary',
            disabled: busy,
          },
            busy && React.createElement('span', { className: 'um-button-spinner', 'aria-hidden': true }),
            busy
              ? translate(isCreate ? 'adminUserCreating' : 'adminUserSaving')
              : isCreate ? translate('adminUserCreateAccount') : translate('adminUserSaveChanges'),
          ),
        ),
      ),
    ),
  );
}

function ActionModal({ actionModal, actionForm, busy, filterRoles, updateActionForm, onSubmit, onClose }) {
  if (!actionModal) return null;
  const isRole = actionModal.type === 'role';
  return React.createElement('div', { className: 'um-backdrop', role: 'presentation' },
    React.createElement('section', { className: 'um-modal um-action-modal', role: 'dialog', 'aria-modal': 'true' },
      React.createElement('h3', null, isRole ? translate('adminUserChangeRole') : translate('adminUserChangeStatus')),
      React.createElement('form', { onSubmit },
        isRole
          ? React.createElement('label', { className: 'um-form-field', htmlFor: 'um-action-role' },
            React.createElement('span', null, translate('adminUserRole')),
            React.createElement('select', { id: 'um-action-role', name: 'role_id', value: actionForm.role_id, onChange: (event) => updateActionForm('role_id', event.target.value) },
              React.createElement('option', { value: '' }, translate('adminUserChooseRole')),
              filterRoles.filter((role) => !role.is_admin
              && ['customer', 'provider'].includes(String(role.name).toLowerCase())).map((role) => React.createElement('option', { key: role.id, value: role.id }, displayRoles(role.name))),
            ),
          )
          : React.createElement(React.Fragment, null,
            React.createElement('label', { className: 'um-form-field', htmlFor: 'um-action-status' },
              React.createElement('span', null, translate('adminUserStatus')),
              React.createElement('select', { id: 'um-action-status', name: 'status', value: actionForm.status, onChange: (event) => updateActionForm('status', event.target.value) },
                React.createElement('option', { value: 'active' }, translate('adminUserStatusActive')),
                React.createElement('option', { value: 'suspended' }, translate('adminUserStatusSuspended')),
              ),
            ),
            React.createElement('label', { className: 'um-form-field', htmlFor: 'um-action-reason' },
              React.createElement('span', null, translate('adminUserReason')),
              React.createElement('textarea', { id: 'um-action-reason', name: 'reason', value: actionForm.reason, onChange: (event) => updateActionForm('reason', event.target.value), required: true }),
            ),
          ),
        React.createElement('div', { className: 'um-modal-actions' },
          React.createElement('button', { type: 'button', className: 'button secondary', onClick: onClose, disabled: busy }, translate('adminUserCancel')),
          React.createElement('button', { type: 'submit', className: 'button', disabled: busy }, translate('adminUserSave')),
        ),
      ),
    ),
  );
}

function DeleteConfirmationModal({ user, busy, onCancel, onConfirmed }) {
  const message = translate('adminUserDeleteConfirmMessage').replace('{name}', user.full_name);
  return React.createElement('div', { className: 'um-backdrop', role: 'presentation' },
    React.createElement('section', {
      className: 'um-modal um-delete-confirmation',
      role: 'alertdialog',
      'aria-modal': 'true',
      'aria-labelledby': 'um-delete-title',
      'aria-describedby': 'um-delete-message',
      'aria-busy': busy,
    },
      React.createElement('div', { className: 'um-modal-heading' },
        React.createElement('h3', { id: 'um-delete-title' }, translate('adminUserDeleteTitle')),
      ),
      React.createElement('p', { id: 'um-delete-message' }, message),
      React.createElement('div', { className: 'um-modal-actions' },
        React.createElement('button', {
          type: 'button',
          className: 'button secondary',
          onClick: onCancel,
          disabled: busy,
        }, translate('adminUserCancel')),
        React.createElement('button', {
          type: 'button',
          className: 'button um-delete-confirm-button',
          onClick: () => {
            if (typeof onConfirmed === 'function') onConfirmed(user.id);
            else console.error('onConfirmed callback is missing or invalid');
          },
          disabled: busy,
        }, busy ? translate('adminUserDeleting') : translate('adminUserDelete')),
      ),
    ),
  );
}

function AdminUserManagement(props) {
  const { initialUsers = null, currentAdminId = null, canCreateUser = false, mode = 'all' } = props;
  const [initialQuery] = useState(() => parseUserManagementQuery(
    typeof window === 'undefined' ? '' : window.location.search,
  ));
  const [focusId, setFocusId] = useState(initialQuery.focusId);
  const initialQueryText = initialQuery.q || initialQuery.focusId;
  const initialFilters = {
    q: initialQueryText,
    status: initialQuery.status,
    registrationReviewStatus: initialQuery.registrationReviewStatus,
    verificationStatus: initialQuery.verificationStatus,
    role: mode === 'customers' ? 'customer' : mode === 'providers' ? 'provider' : initialQuery.role,
    userType: initialQuery.userType,
    dateFrom: initialQuery.dateFrom,
    dateTo: initialQuery.dateTo,
    sortBy: initialQuery.sortBy,
    sortDirection: initialQuery.sortDirection,
  };
  const openedFocus = useRef('');
  const [users, setUsers] = useState(initialUsers ?? []);
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(true);
  const [rolesError, setRolesError] = useState('');
  const [filterRoles, setFilterRoles] = useState([]);
  const [pagination, setPagination] = useState({ ...initialPagination, total: initialUsers?.length ?? 0 });
  const [summary, setSummary] = useState({ totalUsers: 0, activeUsers: 0, suspendedUsers: 0, newThisMonth: 0 });
  const [roleCounts, setRoleCounts] = useState({ customer: 0, organizer: 0, vendor: 0, admin: 0 });
  const [hasRoleCounts, setHasRoleCounts] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(initialUsers === null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createdDigitalId, setCreatedDigitalId] = useState('');
  const [searchInput, setSearchInput] = useState(initialQueryText);
  const [filters, setFilters] = useState(initialFilters);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [formErrors, setFormErrors] = useState({});
  const [actionModal, setActionModal] = useState(null);
  const [actionForm, setActionForm] = useState({});
  const [deleteUserTarget, setDeleteUserTarget] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [userDetails, setUserDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState('');
  const [userDashboard, setUserDashboard] = useState(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [skeletonUsers, setSkeletonUsers] = useState(true);
  const [hasError, setHasError] = useState(false);
  const requestId = useRef(0);
  const detailsRequestId = useRef(0);
  const deletionInFlight = useRef(false);
  const saveInFlight = useRef(false);
  const rolesRequestRef = useRef(null);

  const loadUsers = useCallback(async (page, nextFilters, pageSize) => {
    const request = ++requestId.current;
    setLoading(true);
    setError('');
    setHasError(false);
    setSkeletonUsers(true);
    try {
      const params = buildUserManagementRequestParams(page, pageSize, nextFilters);
      const response = await apiClient.get('/admin/users', { params });
      if (request !== requestId.current) return;
      setUsers(response.data.data);
      setPagination(response.data.pagination);
      if (response.data.summary) setSummary(response.data.summary);
      if (response.data.roleCounts) {
        setRoleCounts(response.data.roleCounts);
        setHasRoleCounts(true);
      }
      setSkeletonUsers(false);
    } catch (issue) {
      if (request === requestId.current) {
        setError(issue.message || 'Unable to load users.');
        setHasError(true);
        setSkeletonUsers(false);
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, []);

  const loadRoles = useCallback(async () => {
    if (rolesRequestRef.current) return rolesRequestRef.current;
    setRolesLoading(true);
    setRolesError('');
    const request = apiClient.get('/admin/roles', { params: { pageSize: 100 } })
      .then((response) => {
        const payload = response && response.data ? response.data : null;
        const allRoles = Array.isArray(payload && payload.data)
          ? payload.data
          : (Array.isArray(payload) ? payload : []);
        setFilterRoles(allRoles);
        const availableRoles = allRoles.filter((role) => {
          const name = String(role?.name || '').toLowerCase();
          return role?.is_active
            && ['admin', 'customer', 'provider'].includes(name)
            && (name !== 'admin' || (role.is_assignable === true && !role.is_super_admin));
        });
        setRoles(availableRoles);
        const customer = availableRoles.find((role) => String(role.name).toLowerCase() === 'customer');
        if (customer) {
          setForm((current) => current.role_id
            ? current
            : { ...current, role_id: String(customer.id) });
        }
      })
      .catch((issue) => {
        const message = (issue && issue.message) || translate('adminUserRolesLoadFailed');
        setRolesError(message);
        setError((current) => current || message);
      })
      .finally(() => {
        setRolesLoading(false);
        rolesRequestRef.current = null;
      });
    rolesRequestRef.current = request;
    return request;
  }, []);

  useEffect(() => {
    if (!focusId || loading || openedFocus.current === focusId) return;
    const user = users.find((row) => Number(row.id) === Number(focusId));
    if (user) {
      openedFocus.current = focusId;
      openUserDetails(user);
    }
  }, [focusId, loading, users]);

  useEffect(() => {
    loadRoles();
  }, [loadRoles]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handlePopState = () => {
      const query = parseUserManagementQuery(window.location.search);
      const queryText = query.q || query.focusId;
      setFocusId(query.focusId);
      setSearchInput(queryText);
      setFilters({ ...query, q: queryText });
      setPagination((current) => ({ ...current, page: 1 }));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (initialUsers !== null) return;
    loadUsers(pagination.page, filters, pagination.pageSize);
  }, [filters, initialUsers, loadUsers, pagination.page, pagination.pageSize]);

  useEffect(() => {
    const presetRole = mode === 'customers' ? 'customer' : mode === 'providers' ? 'provider' : '';
    if (presetRole && filters.role !== presetRole) {
      setFilters((current) => ({ ...current, role: presetRole }));
    }
  }, [mode]);

  function updateForm(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function updateActionForm(field, value) {
    setActionForm((current) => ({ ...current, [field]: value }));
  }

  function applyFilters(event) {
    event.preventDefault();
    const next = { ...filters, q: searchInput.trim() };
    setFilters(next);
    setSelectedIds([]);
    setPagination((current) => ({ ...current, page: 1 }));
    const query = updateUserManagementQuery(window.location.search, next);
    if (window.history) {
      window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }
  }

  function changeFilter(field, value) {
    const next = { ...filters, [field]: value };
    setFilters(next);
    setSelectedIds([]);
    setPagination((current) => ({ ...current, page: 1 }));
    const query = updateUserManagementQuery(window.location.search, next);
    if (window.history) {
      window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }
  }

  function clearFilters() {
    const next = {
      q: '',
      status: '',
      registrationReviewStatus: '',
      verificationStatus: '',
      role: '',
      userType: '',
      dateFrom: '',
      dateTo: '',
      sortBy: 'created_at',
      sortDirection: 'desc',
    };
    setSearchInput('');
    setFilters(next);
    setSelectedIds([]);
    setPagination((current) => ({ ...current, page: 1 }));
    const query = updateUserManagementQuery(window.location.search, next);
    if (window.history) {
      window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
    }
  }

  function startCreate() {
    if (!canCreateUser) return;
    const customer = roles.find((role) => String(role.name).toLowerCase() === 'customer');
    setForm({ ...emptyForm, role_id: customer ? String(customer.id) : '' });
    setFormErrors({});
    setCreatedDigitalId('');
    setUploadProgress(0);
    setModal({ type: 'create' });
    if (filterRoles.length === 0 || rolesError) loadRoles();
  }

  function startEdit(user) {
    setForm({ ...emptyForm, full_name: user.full_name, email: user.email, phone: user.phone || '' });
    setFormErrors({});
    setModal({ type: 'edit', user });
  }

  function startStatusChange(user) {
    const status = user.status === 'suspended' ? 'active' : 'suspended';
    setActionForm({ status, reason: '' });
    setActionModal({ type: 'status', user });
  }

  function startRoleChange(user) {
    if (user.roles?.toLowerCase().includes('admin')) return;
    setActionForm({ role_id: user.role_id ? String(user.role_id) : '' });
    setActionModal({ type: 'role', user });
  }

  async function saveUser(event) {
    event.preventDefault();
    if (saveInFlight.current) return;
    setError('');
    setNotice('');
    setCreatedDigitalId('');
    if (modal.type === 'create') {
      const allowedRoleIds = roles.map((role) => role.id);
      const validationErrors = validateCreateUserForm(form, translate, allowedRoleIds);
      setFormErrors(validationErrors);
      if (Object.keys(validationErrors).length) {
        const firstInvalidField = Object.keys(validationErrors)[0];
        window.requestAnimationFrame(() => document.getElementById(`um-${firstInvalidField}`)?.focus());
        return;
      }
    }
    saveInFlight.current = true;
    setBusy(true);
    setUploadProgress(0);
    try {
      if (modal.type === 'edit' && !window.confirm(translateText(`Save profile changes for ${modal.user.full_name}?`))) return;
      const photoFile = form._profilePhotoFile;
      const formPayload = Object.fromEntries(
        Object.entries(form).filter(([key]) => !key.startsWith('_profilePhoto') && key !== 'confirm_password'),
      );
      const basePayload = { ...formPayload, phone: form.phone.trim() || null };
      if (modal.type === 'create') {
        let payload = basePayload;
        const requestOptions = {};
        if (photoFile) {
          const formData = new FormData();
          Object.entries(basePayload).forEach(([key, value]) => {
            if (value !== undefined && value !== null) formData.append(key, String(value));
          });
          formData.append('profile_photo', photoFile);
          payload = formData;
          requestOptions.onUploadProgress = (event) => {
            if (event.total) setUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
          };
        }
        const response = await apiClient.post('/admin/users', payload, requestOptions);
        setCreatedDigitalId(response.data.data.digital_id);
        setNotice(translate('adminUserCreated'));
        setForm(emptyForm);
        setModal(null);
        await loadUsers(pagination.page, filters, pagination.pageSize);
      } else {
        delete basePayload.username;
        delete basePayload.email;
        delete basePayload.role_id;
        delete basePayload.password;
        delete basePayload.fid_number;
        await apiClient.patch(`/admin/users/${modal.user.id}`, basePayload);
        setNotice(translate('adminUserUpdated'));
        setModal(null);
        await loadUsers(pagination.page, filters, pagination.pageSize);
      }
    } catch (issue) {
      if (modal?.type === 'create' && issue.status === 409
        && (issue.field === 'email' || /email|ኢሜይል/i.test(issue.message || ''))) {
        setFormErrors((current) => ({ ...current, email: translate('adminUserEmailExists') }));
      } else if (modal?.type === 'create' && issue.status === 409
        && (issue.field === 'phone' || /phone|ስልክ/i.test(issue.message || ''))) {
        setFormErrors((current) => ({ ...current, phone: translate('adminUserPhoneExists') }));
      } else if (modal?.type === 'create' && Array.isArray(issue.details)) {
        setFormErrors((current) => ({
          ...current,
          ...Object.fromEntries(issue.details
            .filter((detail) => typeof detail.field === 'string')
            .map((detail) => [detail.field, detail.message])),
        }));
        setError(issue.message || 'Please correct the highlighted fields.');
      } else if (modal?.type === 'create' && issue.status === 400 && /profile photo|image|photo/i.test(issue.message || '')) {
        setFormErrors((current) => ({ ...current, _upload: issue.message }));
      } else {
        setError(issue.message || 'The user could not be saved.');
      }
    } finally {
      saveInFlight.current = false;
      setBusy(false);
    }
  }

  function startStatusChange(user) {
    const status = user.status === 'suspended' ? 'active' : 'suspended';
    setActionForm({ status, reason: '' });
    setActionModal({ type: 'status', user });
  }

  function startRoleChange(user) {
    if (user.roles?.toLowerCase().includes('admin')) return;
    setActionForm({ role_id: user.role_id ? String(user.role_id) : '' });
    setActionModal({ type: 'role', user });
  }

  async function saveSensitiveChange(event) {
    event.preventDefault();
    if (!window.confirm(translateText(actionModal.type === 'status'
      ? `Confirm changing this account to ${actionForm.status}?`
      : 'Confirm changing this user’s role?'))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (actionModal.type === 'status') {
        await apiClient.patch(`/admin/users/${actionModal.user.id}/status`, { status: actionForm.status, reason: actionForm.reason.trim() });
        setNotice(actionForm.status === 'active' ? translate('adminUserReactivated') : translate('adminUserDeactivated'));
      } else {
        await apiClient.patch(`/admin/users/${actionModal.user.id}/role`, { role_id: Number(actionForm.role_id) });
        setNotice(translate('adminUserRoleUpdated'));
      }
      setActionModal(null);
      await loadUsers(pagination.page, filters, pagination.pageSize);
    } catch (issue) {
      setError(issue.message || 'The account change could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  async function reviewRegistration(user, decision) {
    const confirmation = decision === 'approved'
      ? translate('adminUserApproveRegistrationConfirm')
      : translate('adminUserRejectRegistrationConfirm');
    if (!window.confirm(`${confirmation} ${user.full_name || user.email}?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiClient.patch(`/admin/users/${user.id}/registration-review`, { decision });
      setNotice(translate(decision === 'approved'
        ? 'adminUserRegistrationApproved'
        : 'adminUserRegistrationRejected'));
      await loadUsers(pagination.page, filters, pagination.pageSize);
    } catch (issue) {
      setError(issue.message || translate('adminUserRegistrationReviewFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function initiatePasswordReset(user) {
    if (!window.confirm(translateText(`Send a password reset verification code to ${user.email}? The current password will not be disclosed.`))) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await apiClient.post(`/admin/users/${user.id}/password-reset`, {});
      setNotice(response.data.message || 'Password reset was initiated.');
    } catch (issue) {
      setError(issue.message || 'Password reset could not be initiated.');
    } finally {
      setBusy(false);
    }
  }

  async function resendInvitation(user) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiClient.post(`/admin/users/${user.id}/resend-invite`, {});
      setNotice(translate('adminUserResendEmailGeneric'));
    } catch (issue) {
      if (issue.code === 'EMAIL_VERIFICATION_UNAVAILABLE') {
        setError(verificationUnavailableMessage(issue));
      } else if (issue.status === 429 || issue.code === 'VERIFICATION_RESEND_RATE_LIMITED') {
        setError(translate('adminUserResendRateLimited'));
      } else if (issue.code === 'ACCOUNT_VERIFICATION_EMAIL_FAILED') {
        setError(translate('adminUserResendVerificationFailed'));
      } else {
        setError(issue.message || translate('adminUserInviteResendFailed'));
      }
    } finally {
      setBusy(false);
    }
  }

  const exportUsers = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/users/export', { responseType: 'blob' });
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'text/csv;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'eventhub-users.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setNotice(translate('adminUserExportComplete'));
    } catch (issue) {
      setError(issue.message || translate('adminUserExportFailed'));
    } finally {
      setBusy(false);
    }
  }, [busy]);

  async function openUserDetails(user) {
    const request = ++detailsRequestId.current;
    const role = canonicalDashboardRole(user);
    const hasDashboard = role === 'provider' || role === 'customer';
    setSelectedUser(user);
    setUserDetails(null);
    setDetailsError('');
    setUserDashboard(null);
    setDashboardError('');
    setDetailsLoading(true);
    setDashboardLoading(hasDashboard);
    if (hasDashboard) {
      Promise.resolve()
        .then(() => apiClient.get(`/admin/users/${user.id}/dashboard`))
        .then((response) => {
          if (request === detailsRequestId.current) setUserDashboard(response.data.data);
        })
        .catch((issue) => {
          if (request === detailsRequestId.current) {
            setDashboardError(issue.message || translate('adminUserDashboardLoadFailed'));
          }
        })
        .finally(() => {
          if (request === detailsRequestId.current) setDashboardLoading(false);
        });
    }
    try {
      const [profile, activity] = await Promise.allSettled([
        apiClient.get(`/admin/users/${user.id}`),
        apiClient.get(`/admin/users/${user.id}/activity`),
      ]);
      if (request === detailsRequestId.current) {
        if (profile.status === 'fulfilled') {
          setSelectedUser(profile.value.data.data);
        } else {
          setDetailsError(profile.reason.message || 'Unable to load this user’s details.');
        }
        if (activity.status === 'fulfilled') {
          setUserDetails(activity.value.data.data);
        } else {
          setDetailsError((current) => current || activity.reason.message || 'Unable to load account activity.');
        }
      }
    } finally {
      if (request === detailsRequestId.current) setDetailsLoading(false);
    }
  }

  function closeUserDetails() {
    detailsRequestId.current += 1;
    setSelectedUser(null);
    setUserDetails(null);
    setUserDashboard(null);
    setDetailsError('');
    setDashboardError('');
    setDetailsLoading(false);
    setDashboardLoading(false);
  }

  function openDeleteConfirmation(user) {
    if (!user || user.id == null) {
      setError(translate('adminUserDeleteFailed'));
      return;
    }
    setError('');
    setNotice('');
    setDeleteUserTarget(user);
  }

  async function deleteUser(userId) {
    if (busy || deletionInFlight.current) return;
    const id = Number(userId);
    if (!Number.isSafeInteger(id) || id < 1) {
      setError(translate('adminUserDeleteFailed'));
      return;
    }
    deletionInFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiClient.delete(`/admin/users/${id}`);
      setDeleteUserTarget(null);
      setSelectedIds((current) => current.filter((selectedId) => selectedId !== id));
      setNotice(translate('adminUserDeleted'));
      const nextPage = users.length === 1 && pagination.page > 1
        ? pagination.page - 1
        : pagination.page;
      await loadUsers(nextPage, filters, pagination.pageSize);
    } catch (issue) {
      setError(issue.message || translate('adminUserDeleteFailed'));
    } finally {
      deletionInFlight.current = false;
      setBusy(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(pagination.total / pagination.pageSize));
  const firstItem = pagination.total ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const lastItem = Math.min(pagination.page * pagination.pageSize, pagination.total);
  const allVisibleSelected = users.length > 0
    && users.every((user) => selectedIds.includes(Number(user.id)));

  function renderTableRow(user, busy, currentAdminId, actions) {
    const statusTone = user.registration_review_status
      || (user.status === 'active' && user.email_verified === false ? 'pending' : user.status || 'unknown');
    const mainRole = canonicalDashboardRole(user);
    const userTypeLabel = mainRole === 'provider'
      ? user.vendor_profile_id ? 'Vendor' : 'Organizer'
      : mainRole === 'admin' ? 'Administrator' : mainRole === 'customer' ? 'Customer' : 'Unassigned';
    return React.createElement('tr', { key: user.id },
      React.createElement('td', { className: 'um-select-cell' },
        React.createElement('input', {
          type: 'checkbox',
          checked: selectedIds.includes(Number(user.id)),
          'aria-label': `Select ${user.full_name}`,
          onChange: (event) => setSelectedIds((current) => event.target.checked
            ? [...new Set([...current, Number(user.id)])]
            : current.filter((id) => id !== Number(user.id))),
        }),
      ),
      React.createElement('td', null,
        React.createElement('div', { className: 'um-user-cell' },
          React.createElement(AvatarBadge, { user }),
          React.createElement('div', { className: 'um-user-copy' },
            React.createElement('strong', { className: 'um-user-name' }, user.full_name || '—'),
            React.createElement('span', { className: 'um-user-type' }, userTypeLabel),
          ),
        ),
      ),
      React.createElement('td', null, React.createElement('span', { className: 'um-user-email' }, user.email || '—')),
      React.createElement('td', null,
        React.createElement('span', {
          className: `um-role-badge is-${canonicalDashboardRole(user) || 'other'}`,
        }, displayRoles(user.roles) || 'Unassigned'),
      ),
      React.createElement('td', null, React.createElement('span', {
        className: `um-status-badge is-${String(statusTone).toLowerCase()}`,
      }, statusLabel(user.status, user.registration_review_status, user.email_verified))),
      React.createElement('td', null, displayDate(user.created_at)),
      React.createElement('td', null,
        UserRowActions({ user, busy, currentAdminId, ...actions })
      )
    );
  }

  const tableRows = users.map((user) => renderTableRow(user, busy, currentAdminId, {
    onView: openUserDetails,
    onEdit: startEdit,
    onChangeRole: startRoleChange,
    onSuspend: startStatusChange,
    onResetPassword: initiatePasswordReset,
    onResendVerification: resendInvitation,
    onDelete: openDeleteConfirmation,
    onReviewRegistration: reviewRegistration,
  }));

  function renderNoContent() {
    if (!loading && !hasError && users.length === 0) {
      return React.createElement('div', { className: 'um-empty-state' },
        React.createElement(UserRound, { size: 28 }),
        React.createElement('strong', null, translate('adminUserEmpty')),
        React.createElement('span', null, 'Try changing your search or filters.')
      );
    }
    return null;
  }

  const noContent = renderNoContent();
  const userTypeTabs = [
    { value: '', label: 'All Users', count: hasRoleCounts ? summary.totalUsers : null },
    { value: 'customer', label: 'Customers', count: hasRoleCounts ? roleCounts.customer : null },
    { value: 'organizer', label: 'Organizers', count: hasRoleCounts ? roleCounts.organizer : null },
    { value: 'vendor', label: 'Vendors', count: hasRoleCounts ? roleCounts.vendor : null },
    { value: 'admin', label: 'Administrators', count: hasRoleCounts ? roleCounts.admin : null },
  ];

  return React.createElement('div', { className: 'um-page' },
    React.createElement('div', { className: 'um-page-header' },
      React.createElement('div', { className: 'um-page-title' },
        React.createElement('span', { className: 'um-page-title-icon' }, React.createElement(Users, { size: 21 })),
        React.createElement('div', null,
          React.createElement('p', { className: 'eyebrow' }, translate('adminUserAdministration')),
          React.createElement('h1', null, 'User Management'),
          React.createElement('p', { className: 'muted' }, 'Manage all users, roles, and permissions.'),
        ),
      ),
      React.createElement('div', { className: 'um-heading-actions' },
        React.createElement('button', {
          type: 'button', className: 'button secondary',
          onClick: exportUsers, disabled: busy
        }, translate('adminUserExportCSV')),
        canCreateUser && React.createElement('button', {
          type: 'button', className: 'button um-create-button',
          onClick: startCreate
        }, React.createElement(Plus, { size: 16 }), ' Add User')
      )
    ),
    hasError && React.createElement(ErrorCard, {
      message: error,
      onRetry: () => loadUsers(pagination.page, filters, pagination.pageSize),
    }),
    !hasError && error && React.createElement('div', { className: 'alert error', role: 'alert' },
      error,
      React.createElement('button', { className: 'dismiss', onClick: () => setError(''), 'aria-label': 'Dismiss error' },
        React.createElement(X, { size: 15 })
      )
    ),
    notice && React.createElement('div', { className: 'alert success', role: 'status' },
      notice,
      createdDigitalId && React.createElement(React.Fragment, null,
        translate('adminUserDigitalId'),
        React.createElement('code', null, createdDigitalId)
      ),
      React.createElement('button', { className: 'dismiss', onClick: () => { setNotice(''); setCreatedDigitalId(''); }, 'aria-label': 'Dismiss notice' },
        React.createElement(X, { size: 15 })
      )
    ),

    React.createElement('div', { className: 'um-summary-cards' },
      React.createElement(SummaryCard, {
        title: 'Total Users', count: summary.totalUsers, tone: 'purple', loading, unavailable: !hasRoleCounts,
        icon: React.createElement(Users, { size: 20 }),
      }),
      React.createElement(SummaryCard, {
        title: 'Customers', count: roleCounts.customer, tone: 'blue', loading, unavailable: !hasRoleCounts,
        icon: React.createElement(UserRound, { size: 20 }),
      }),
      React.createElement(SummaryCard, {
        title: 'Organizers', count: roleCounts.organizer, tone: 'orange', loading, unavailable: !hasRoleCounts,
        icon: React.createElement(BriefcaseBusiness, { size: 20 }),
      }),
      React.createElement(SummaryCard, {
        title: 'Vendors', count: roleCounts.vendor, tone: 'green', loading, unavailable: !hasRoleCounts,
        icon: React.createElement(Store, { size: 20 }),
      })
    ),

    React.createElement('nav', { className: 'um-role-tabs', 'aria-label': 'Filter users by type' },
      userTypeTabs.map((tab) => React.createElement('button', {
        key: tab.value || 'all',
        type: 'button',
        className: `um-role-tab${filters.userType === tab.value ? ' is-active' : ''}`,
        'aria-pressed': filters.userType === tab.value,
        onClick: () => changeFilter('userType', tab.value),
      },
      React.createElement('span', null, tab.label),
      React.createElement('span', { className: 'um-role-tab-count' },
        tab.count == null ? '—' : Number(tab.count).toLocaleString()),
      )),
    ),

    React.createElement('form', { className: 'um-filters panel', onSubmit: applyFilters },
      React.createElement('label', { className: 'um-search', htmlFor: 'um-user-search' },
        React.createElement(Search, { size: 16 }),
        React.createElement('input', {
          id: 'um-user-search',
          name: 'search',
          'aria-label': translate('adminUserSearch'),
          placeholder: translate('adminUserSearchPlaceholder'),
          maxLength: 120,
          value: searchInput,
          onChange: (e) => setSearchInput(e.target.value)
        }),
        React.createElement('button', { type: 'submit' }, translate('adminUserSearch'))
      ),
      React.createElement('div', { className: 'um-filter-actions' },
        React.createElement('button', {
          type: 'button',
          className: 'um-clear-filters',
          onClick: clearFilters,
        }, React.createElement(X, { size: 14 }), 'Clear filters'),
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-filter-role' },
        React.createElement('span', null, translate('adminUserRole')),
        React.createElement('select', {
          id: 'um-user-filter-role',
          name: 'role',
          value: filters.role,
          onChange: (e) => changeFilter('role', e.target.value)
        },
          React.createElement('option', { value: '' }, translate('adminUserAllRoles')),
          filterRoles
            .filter((role) => ['admin', 'provider', 'customer'].includes(String(role.name || '').toLowerCase()))
            .map((role) => React.createElement('option', { key: role.name, value: role.name }, displayRoles(role.name)))
        )
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-filter-status' },
        React.createElement('span', null, translate('adminUserStatusFilter')),
        React.createElement('select', {
          id: 'um-user-filter-status',
          name: 'status',
          value: filters.status,
          onChange: (e) => changeFilter('status', e.target.value)
        },
          React.createElement('option', { value: '' }, translate('adminUserAllStatuses')),
          userFilterStatusOptions.map((status) => React.createElement('option', { key: status, value: status }, statusLabel(status)))
        )
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-filter-registration-review' },
        React.createElement('span', null, translate('adminUserRegistrationReviewFilter')),
        React.createElement('select', {
          id: 'um-user-filter-registration-review',
          name: 'registrationReviewStatus',
          value: filters.registrationReviewStatus,
          onChange: (e) => changeFilter('registrationReviewStatus', e.target.value)
        },
          React.createElement('option', { value: '' }, translate('adminUserAllRegistrationReviews')),
          ['pending', 'approved', 'rejected'].map((status) => React.createElement('option', {
            key: status,
            value: status,
          }, translate(`adminUserRegistration${status.charAt(0).toUpperCase()}${status.slice(1)}`)))
        )
      ),
      mode !== 'customers' && React.createElement('label', {
        className: 'um-filter',
        htmlFor: 'um-user-filter-verification-status',
      },
        React.createElement('span', null, translate('adminUserVerificationStatusFilter')),
        React.createElement('select', {
          id: 'um-user-filter-verification-status',
          name: 'verificationStatus',
          value: filters.verificationStatus,
          onChange: (e) => changeFilter('verificationStatus', e.target.value),
        },
          React.createElement('option', { value: '' }, translate('adminUserAllVerificationStatuses')),
          ['pending', 'approved', 'rejected'].map((status) => React.createElement('option', {
            key: status,
            value: status,
          }, translate(`adminUserVerification${status.charAt(0).toUpperCase()}${status.slice(1)}`))),
        ),
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-filter-date-from' },
        React.createElement('span', null, translate('adminUserRegisteredFrom')),
        React.createElement('input', {
          id: 'um-user-filter-date-from',
          name: 'dateFrom',
          type: 'date', value: filters.dateFrom,
          max: filters.dateTo || undefined,
          onChange: (e) => changeFilter('dateFrom', e.target.value)
        }
        )
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-filter-date-to' },
        React.createElement('span', null, translate('adminUserRegisteredTo')),
        React.createElement('input', {
          id: 'um-user-filter-date-to',
          name: 'dateTo',
          type: 'date', value: filters.dateTo, min: filters.dateFrom || undefined,
          onChange: (e) => changeFilter('dateTo', e.target.value)
        }
        )
      ),
      React.createElement('label', { className: 'um-filter', htmlFor: 'um-user-sort-by' },
        React.createElement('span', null, translate('adminUserSortBy')),
        React.createElement('select', {
          id: 'um-user-sort-by',
          name: 'sortBy',
          value: `${filters.sortBy}:${filters.sortDirection}`,
          onChange: (e) => {
            const parts = (e.target.value || '').split(':');
            const sortBy = parts[0] || 'created_at';
            const sortDirection = parts[1] || 'desc';
            const next = { ...filters, sortBy, sortDirection };
            setFilters(next);
            setPagination((current) => ({ ...current, page: 1 }));
            const query = updateUserManagementQuery(window.location.search, next);
            if (window.history) {
              window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
            }
          }
        },
          React.createElement('option', { value: 'created_at:desc' }, translate('adminUserNewestFirst')),
          React.createElement('option', { value: 'created_at:asc' }, translate('adminUserOldestFirst')),
          React.createElement('option', { value: 'full_name:asc' }, translate('adminUserSortNameAZ')),
          React.createElement('option', { value: 'full_name:desc' }, translate('adminUserSortNameZA')),
          React.createElement('option', { value: 'email:asc' }, translate('adminUserSortEmailAZ')),
          React.createElement('option', { value: 'id:desc' }, translate('adminUserSortIdNewest'))
        )
      )
    ),

    React.createElement('section', { className: 'um-table-panel panel', 'aria-busy': loading },
      React.createElement('div', { className: 'um-table-heading' },
        React.createElement('div', null,
          React.createElement('h3', null, 'Registered users'),
          React.createElement('p', null,
            loading ? 'Updating user list…' : `${pagination.total.toLocaleString()} account${pagination.total === 1 ? '' : 's'} found`,
            selectedIds.length > 0 ? ` · ${selectedIds.length} selected` : '',
          )
        ),
        React.createElement('label', { className: 'um-page-size', htmlFor: 'um-user-page-size' },
          'Rows ',
          React.createElement('select', {
            id: 'um-user-page-size',
            name: 'pageSize',
            value: pagination.pageSize,
            onChange: (e) => {
              const pageSize = Number(e.target.value);
              setPagination((current) => ({ ...current, page: 1, pageSize }));
            }
          },
            React.createElement('option', { value: 10 }, '10'),
            React.createElement('option', { value: 20 }, '20'),
            React.createElement('option', { value: 50 }, '50'),
            React.createElement('option', { value: 100 }, '100')
          )
        )
      ),
      React.createElement('div', { className: 'um-table-scroll' },
        React.createElement('table', { className: 'um-table' },
          React.createElement('thead', null,
            React.createElement('tr', null,
              React.createElement('th', { className: 'um-select-cell' },
                React.createElement('input', {
                  type: 'checkbox',
                  checked: allVisibleSelected,
                  disabled: loading || users.length === 0,
                  'aria-label': 'Select all users on this page',
                  onChange: (event) => {
                    const visibleIds = users.map((user) => Number(user.id));
                    setSelectedIds((current) => event.target.checked
                      ? [...new Set([...current, ...visibleIds])]
                      : current.filter((id) => !visibleIds.includes(id)));
                  },
                }),
              ),
              React.createElement('th', null, 'User'),
              React.createElement('th', null, translate('adminUserEmailAddress')),
              React.createElement('th', null, translate('adminUserRole')),
              React.createElement('th', null, 'Status'),
              React.createElement('th', null, 'Joined'),
              React.createElement('th', null, 'Actions')
            )
          ),
          React.createElement('tbody', null,
            loading && skeletonUsers
              ? Array.from({ length: 6 }, (_, index) => React.createElement(SkeletonRow, { key: index }))
              : !loading && users.length > 0
                ? tableRows
                : React.createElement('tr', null,
                  React.createElement('td', { colSpan: 7 }, noContent),
                ),
          )
        )
      ),
      !loading && users.length > 0 && React.createElement('nav', { className: 'um-pagination', 'aria-label': 'User pagination' },
        React.createElement('button', {
          type: 'button',
          disabled: pagination.page <= 1,
          onClick: () => setPagination((current) => ({ ...current, page: current.page - 1 })),
        }, translate('adminUserPreviousPage')),
        React.createElement('span', null, `${firstItem}-${lastItem} / ${pagination.total}`),
        React.createElement('button', {
          type: 'button',
          disabled: pagination.page >= totalPages,
          onClick: () => setPagination((current) => ({ ...current, page: current.page + 1 })),
        }, translate('adminUserNextPage')),
      )
    ),
    modal && React.createElement(UserModal, {
      modal,
      form,
      formErrors,
      roles,
      rolesError,
      loadRoles,
      rolesLoading,
      busy,
      uploadProgress,
      setFormErrors,
      updateForm,
      onSubmit: saveUser,
      onClose: () => setModal(null),
    }),
    React.createElement(ActionModal, {
      actionModal,
      actionForm,
      busy,
      filterRoles,
      updateActionForm,
      onSubmit: saveSensitiveChange,
      onClose: () => setActionModal(null),
    }),
    deleteUserTarget && React.createElement(DeleteConfirmationModal, {
      user: deleteUserTarget,
      busy,
      onCancel: () => {
        if (!busy) setDeleteUserTarget(null);
      },
      onConfirmed: deleteUser,
    }),
    selectedUser && React.createElement(UserDetailsModal, {
      user: selectedUser,
      activity: userDetails,
      dashboard: userDashboard,
      detailsLoading,
      detailsError,
      dashboardLoading,
      dashboardError,
      onClose: closeUserDetails,
    }),
  );
}

export default AdminUserManagement;