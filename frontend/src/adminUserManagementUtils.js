const userStatuses = new Set(['active', 'suspended', 'pending']);
const registrationReviewStatuses = new Set(['pending', 'approved', 'rejected']);
const verificationStatuses = new Set(['pending', 'approved', 'verified', 'rejected']);
const userSortFields = new Set(['id', 'full_name', 'email', 'status', 'created_at', 'roles']);
const userListFilterKeys = [
  'q', 'status', 'registrationReviewStatus', 'verificationStatus', 'role', 'userType',
  'dateFrom', 'dateTo', 'sortBy', 'sortDirection',
];
const userTypes = new Set(['customer', 'organizer', 'vendor', 'admin']);
export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
const allowedProfilePhotoTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isValidPhoneNumber(value) {
  const phone = String(value ?? '').trim();
  return phone.length <= 40 && /^(09\d{8}|\+2519\d{8})$/.test(phone);
}

export function buildUserManagementRequestParams(page, pageSize, filters) {
  return {
    page,
    pageSize,
    ...Object.fromEntries(userListFilterKeys
      .map((key) => [key, filters[key]])
      .filter(([, value]) => value !== '' && value !== undefined && value !== null)),
  };
}

export function validateProfilePhotoFile(file, translate) {
  if (!file) return '';
  if (!allowedProfilePhotoTypes.has(file.type)) return translate('adminUserInvalidFileType');
  if (file.size === 0) return translate('adminUserPhotoEmpty');
  if (file.size > MAX_PROFILE_PHOTO_BYTES) return translate('adminUserFileTooLarge');
  return '';
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function parseUserManagementQuery(search = '') {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  const query = (params.get('q') || '').trim();
  const role = (params.get('role') || '').trim();
  const dateFrom = params.get('dateFrom') || '';
  const dateTo = params.get('dateTo') || '';
  const validDateRange = (!dateFrom || isValidDate(dateFrom))
    && (!dateTo || isValidDate(dateTo))
    && (!dateFrom || !dateTo || dateFrom <= dateTo);

  return {
    focusId: /^\d+$/.test(params.get('focus') || '') ? params.get('focus') : '',
    q: query.length <= 120 ? query : '',
    status: userStatuses.has(params.get('status')) ? params.get('status') : '',
    registrationReviewStatus: registrationReviewStatuses.has(params.get('registrationReviewStatus'))
      ? params.get('registrationReviewStatus')
      : '',
    verificationStatus: verificationStatuses.has(params.get('verificationStatus'))
      ? params.get('verificationStatus')
      : '',
    role: role.length > 0 && role.length <= 80 ? role : '',
    userType: userTypes.has(params.get('userType')) ? params.get('userType') : '',
    dateFrom: validDateRange ? dateFrom : '',
    dateTo: validDateRange ? dateTo : '',
    sortBy: userSortFields.has(params.get('sortBy')) ? params.get('sortBy') : 'created_at',
    sortDirection: ['asc', 'desc'].includes(params.get('sortDirection')) ? params.get('sortDirection') : 'desc',
  };
}

export function updateUserManagementQuery(search, filters) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  for (const key of [
    'q', 'status', 'registrationReviewStatus', 'verificationStatus', 'role', 'userType', 'dateFrom', 'dateTo',
  ]) {
    const value = String(filters[key] || '').trim();
    if (value) params.set(key, value);
    else params.delete(key);
  }
  params.set('sortBy', filters.sortBy);
  params.set('sortDirection', filters.sortDirection);
  return params.toString();
}

export function validateCreateUserForm(form, translate, allowedRoleIds = null) {
  const errors = {};
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const fullName = String(form.full_name ?? '').trim();
  const email = String(form.email ?? '').trim();
  const phone = String(form.phone ?? '').trim();
  const password = String(form.password ?? '');
  const confirmPassword = String(form.confirm_password ?? '');
  if (!fullName) {
    errors.full_name = translate('adminUserFullNameRequired');
  } else if (fullName.length < 3) {
    errors.full_name = translate('adminUserFullNameMinLength');
  } else if (fullName.length > 160) {
    errors.full_name = translate('adminUserFullNameTooLong');
  }
  if (!email) {
    errors.email = translate('adminUserEmailRequired');
  } else if (email.length > 254) {
    errors.email = translate('adminUserEmailTooLong');
  } else if (!emailPattern.test(email)) {
    errors.email = translate('adminUserEmailInvalid');
  }
  if (phone && !isValidPhoneNumber(phone)) {
    errors.phone = translate('adminUserPhoneInvalid');
  }
  if (!password) {
    errors.password = translate('adminUserPasswordRequired');
  } else if (password.length < 8 || password.length > 128
    || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)
    || new TextEncoder().encode(password).length > 72) {
    errors.password = translate('adminUserPasswordWeak');
  }
  if (!confirmPassword) {
    errors.confirm_password = translate('adminUserConfirmPasswordRequired');
  } else if (confirmPassword !== password) {
    errors.confirm_password = translate('adminUserPasswordMismatch');
  }
  if (!form.role_id) {
    errors.role_id = translate('adminUserAccountTypeRequired');
  } else if (allowedRoleIds
    && !allowedRoleIds.map(String).includes(String(form.role_id))) {
    errors.role_id = translate('adminUserRoleNotAllowed');
  }
  const fidNumber = String(form.fid_number || '').trim();
  if (fidNumber.length > 120) {
    errors.fid_number = translate('adminUserFidNumberTooLong');
  } else if (fidNumber && !/^\d+$/.test(fidNumber)) {
    errors.fid_number = translate('adminUserFidNumberInvalid');
  }
  return errors;
}
