const userStatuses = new Set(['active', 'suspended', 'pending']);
const userSortFields = new Set(['id', 'full_name', 'email', 'status', 'created_at', 'roles']);
const userListFilterKeys = ['q', 'status', 'role', 'dateFrom', 'dateTo', 'sortBy', 'sortDirection'];
export const MAX_PROFILE_PHOTO_BYTES = 5 * 1024 * 1024;
const allowedProfilePhotoTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

function isValidPhoneNumber(value) {
  const phone = String(value ?? '').trim();
  const compact = phone.replace(/[\s().-]/g, '');
  const normalized = /^0[79]\d{8}$/.test(compact)
    ? `+251${compact.slice(1)}`
    : /^251[79]\d{8}$/.test(compact)
      ? `+${compact}`
      : compact;
  return phone.length <= 40
    && /^\+(?:251[79]\d{8}|(?!251)[1-9]\d{7,14})$/.test(normalized);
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
    role: role.length > 0 && role.length <= 80 ? role : '',
    dateFrom: validDateRange ? dateFrom : '',
    dateTo: validDateRange ? dateTo : '',
    sortBy: userSortFields.has(params.get('sortBy')) ? params.get('sortBy') : 'created_at',
    sortDirection: ['asc', 'desc'].includes(params.get('sortDirection')) ? params.get('sortDirection') : 'desc',
  };
}

export function updateUserManagementQuery(search, filters) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  for (const key of ['q', 'status', 'role', 'dateFrom', 'dateTo']) {
    const value = String(filters[key] || '').trim();
    if (value) params.set(key, value);
    else params.delete(key);
  }
  params.set('sortBy', filters.sortBy);
  params.set('sortDirection', filters.sortDirection);
  return params.toString();
}

export function validateCreateUserForm(form, translate, allowedRoleIds = null, roles = []) {
  const errors = {};
  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const fullName = String(form.full_name ?? '').trim();
  const email = String(form.email ?? '').trim();
  const phone = String(form.phone ?? '').trim();
  const password = String(form.password || '');

  if (!fullName) {
    errors.full_name = translate('adminUserFullNameRequired');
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
  if (!phone) {
    errors.phone = translate('adminUserPhoneRequired');
  } else if (!isValidPhoneNumber(phone)) {
    errors.phone = translate('adminUserPhoneInvalid');
  }
  if (!password) {
    errors.password = translate('adminUserPasswordRequired');
  } else if (password.length < 12 || password.length > 16
    || new TextEncoder().encode(password).length > 72) {
    errors.password = translate('adminUserPasswordRequirements');
  }
  if (!form.confirm_password) {
    errors.confirm_password = translate('adminUserConfirmPasswordRequired');
  } else if (password !== form.confirm_password) {
    errors.confirm_password = translate('adminUserPasswordMismatch');
  }
  if (!form.role_id) {
    errors.role_id = translate('adminUserAccountTypeRequired');
  } else if (allowedRoleIds
    && !allowedRoleIds.map(String).includes(String(form.role_id))) {
    errors.role_id = translate('adminUserRoleNotAllowed');
  }
  const selectedRoleName = String(
    roles.find((role) => String(role.id) === String(form.role_id))?.name || '',
  ).toLowerCase();
  if (selectedRoleName === 'provider') {
    const businessName = String(form.business_name ?? '').trim();
    if (!businessName) {
      errors.business_name = translate('adminUserBusinessNameRequired');
    } else if (businessName.length > 160) {
      errors.business_name = translate('adminUserBusinessNameTooLong');
    }
    if (!String(form.category_id || '').trim()) {
      errors.category_id = translate('adminUserCategoryRequired');
    }
  }
  const fidNumber = String(form.fid_number || '').trim();
  if (fidNumber.length > 120) {
    errors.fid_number = translate('adminUserFidNumberTooLong');
  }
  return errors;
}
