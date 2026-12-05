import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildUserManagementRequestParams,
  parseUserManagementQuery,
  updateUserManagementQuery,
  validateCreateUserForm,
  validateProfilePhotoFile,
} from '../src/adminUserManagementUtils.js';
import { translate } from '../src/language.js';

const key = (value) => value;
const validForm = {
  full_name: 'Taylor Example',
  email: 'taylor@example.test',
  phone: '+251912345678',
  password: 'SecurePass123',
  confirm_password: 'SecurePass123',
  role_id: '4',
};

test('user-management query parsing applies defaults and rejects invalid filters safely', () => {
  assert.deepEqual(parseUserManagementQuery(''), {
    focusId: '',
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
  });
  assert.deepEqual(parseUserManagementQuery(
    '?q=vendor&status=unknown&role=vendor&dateFrom=2026-02-31&sortBy=unsafe&sortDirection=up&focus=bad',
  ), {
    focusId: '',
    q: 'vendor',
    status: '',
    registrationReviewStatus: '',
    verificationStatus: '',
    role: 'vendor',
    userType: '',
    dateFrom: '',
    dateTo: '',
    sortBy: 'created_at',
    sortDirection: 'desc',
  });
});
test('user-management query parsing and updates preserve valid filters and unrelated parameters', () => {
  const filters = parseUserManagementQuery(
    '?q=vendor&status=active&registrationReviewStatus=pending&verificationStatus=approved&role=vendor&userType=vendor&dateFrom=2026-01-01&dateTo=2026-01-31&sortBy=email&sortDirection=asc&focus=42&tab=users',
  );
  assert.deepEqual(filters, {
    focusId: '42',
    q: 'vendor',
    status: 'active',
    registrationReviewStatus: 'pending',
    verificationStatus: 'approved',
    role: 'vendor',
    userType: 'vendor',
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    sortBy: 'email',
    sortDirection: 'asc',
  });
  assert.equal(updateUserManagementQuery('?focus=42&tab=users', filters),
    'focus=42&tab=users&q=vendor&status=active&registrationReviewStatus=pending&verificationStatus=approved&role=vendor&userType=vendor&dateFrom=2026-01-01&dateTo=2026-01-31&sortBy=email&sortDirection=asc');
});

test('user-list API params exclude UI-only focus state and match the strict backend query schema', () => {
  const filters = parseUserManagementQuery('?focus=42&tab=users&role=provider&verificationStatus=approved');
  assert.deepEqual(buildUserManagementRequestParams(1, 20, {
    ...filters,
    q: filters.q || filters.focusId,
  }), {
    page: 1,
    pageSize: 20,
    q: '42',
    role: 'provider',
    verificationStatus: 'approved',
    sortBy: 'created_at',
    sortDirection: 'desc',
  });

});

test('user-type tabs persist their value in URLs and send the scoped type to the backend', () => {
  const filters = parseUserManagementQuery('?userType=organizer');
  assert.equal(filters.userType, 'organizer');
  assert.deepEqual(buildUserManagementRequestParams(1, 20, filters), {
    page: 1,
    pageSize: 20,
    userType: 'organizer',
    sortBy: 'created_at',
    sortDirection: 'desc',
  });
  assert.equal(parseUserManagementQuery('?userType=super-admin').userType, '');
});

test('create-user validation reports required, format, and phone errors', () => {
  const errors = validateCreateUserForm({
    ...validForm,
    full_name: ' ',
    email: 'not-an-email',
    phone: '12x',
    role_id: '',
  }, key);

  assert.deepEqual(errors, {
    full_name: 'adminUserFullNameRequired',
    email: 'adminUserEmailInvalid',
    phone: 'adminUserPhoneInvalid',
    role_id: 'adminUserAccountTypeRequired',
  });
});

test('create-user validation accepts optional phone and FID values', () => {
  assert.deepEqual(validateCreateUserForm({ ...validForm, fid_number: '' }, key, ['2', '3', '4']), {});
  assert.deepEqual(validateCreateUserForm({ ...validForm, phone: '' }, key, ['2', '3', '4']), {});
});

test('create-user validation accepts only the required Ethiopian phone formats and field limits', () => {
  for (const phone of ['0912345678', '+251912345678']) {
    assert.equal(validateCreateUserForm({ ...validForm, phone }, key, ['4']).phone, undefined);
  }
  for (const phone of ['251912345678', '+25191234567', '+12025550123', '0712345678']) {
    assert.equal(validateCreateUserForm({ ...validForm, phone }, key, ['4']).phone, 'adminUserPhoneInvalid');
  }
  assert.deepEqual(validateCreateUserForm({
    ...validForm,
    full_name: 'N'.repeat(161),
    email: `${'a'.repeat(245)}@example.test`,
    role_id: '4',
  }, key, ['4']), {
    full_name: 'adminUserFullNameTooLong',
    email: 'adminUserEmailTooLong',
  });
});

test('administrator creation accepts only the roles exposed by the authorized role list', () => {
  const errors = validateCreateUserForm({ ...validForm, role_id: '5' }, key, ['2', '3', '4']);
  assert.deepEqual(errors, { role_id: 'adminUserRoleNotAllowed' });
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '1' }, key, ['1', '2', '3', '4']), {});
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '2' }, key, ['1', '2', '3', '4']), {});
});

test('role fields validate with localized messages', () => {
  const errors = validateCreateUserForm({
    ...validForm,
    role_id: '5',
  }, (messageKey) => translate(messageKey, 'am'), ['1', '2', '3', '4']);
  assert.match(errors.role_id, /ደንበኛ|የዝግጅት|ይምረጡ/);
});

test('provider account creation does not require business details and FID remains optional', () => {
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '4', fid_number: '' }, key, ['2', '4']), {});
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '2' }, key, ['2', '4']), {});
});

test('profile photo validation enforces supported image types and the 5 MB limit', () => {
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 1024 }, key), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/png', size: 5 * 1024 * 1024 }, key), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/gif', size: 1024 }, key), 'adminUserInvalidFileType');
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 0 }, key), 'adminUserPhotoEmpty');
  assert.equal(validateProfilePhotoFile({ type: 'image/webp', size: 5 * 1024 * 1024 + 1 }, key), 'adminUserFileTooLarge');
  assert.equal(validateProfilePhotoFile(null, key), '');
});

test('create-account validation checks password strength, numeric FID, and role without a username field', () => {
  assert.deepEqual(validateCreateUserForm(validForm, key, ['4']), {});
  assert.deepEqual(validateCreateUserForm({
    ...validForm,
    full_name: 'Al',
    password: 'weak',
    confirm_password: '',
    fid_number: 'D/F123',
  }, key, ['4']), {
    full_name: 'adminUserFullNameMinLength',
    password: 'adminUserPasswordWeak',
    confirm_password: 'adminUserConfirmPasswordRequired',
    fid_number: 'adminUserFidNumberInvalid',
  });
  assert.deepEqual(validateCreateUserForm({
    ...validForm,
    confirm_password: 'DifferentPass123',
  }, key, ['4']), {
    confirm_password: 'adminUserPasswordMismatch',
  });
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '1' }, key, ['2', '3', '4']), {
    role_id: 'adminUserRoleNotAllowed',
  });
});
