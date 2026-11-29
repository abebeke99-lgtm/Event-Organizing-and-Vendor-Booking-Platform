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
  phone: '+1 (202) 555-0123',
  password: 'StrongPass123!',
  confirm_password: 'StrongPass123!',
  role_id: '4',
};

test('user-management query parsing applies defaults and rejects invalid filters safely', () => {
  assert.deepEqual(parseUserManagementQuery(''), {
    focusId: '',
    q: '',
    status: '',
    role: '',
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
    role: 'vendor',
    dateFrom: '',
    dateTo: '',
    sortBy: 'created_at',
    sortDirection: 'desc',
  });
});

test('user-management query parsing and updates preserve valid filters and unrelated parameters', () => {
  const filters = parseUserManagementQuery(
    '?q=vendor&status=active&role=vendor&dateFrom=2026-01-01&dateTo=2026-01-31&sortBy=email&sortDirection=asc&focus=42&tab=users',
  );
  assert.deepEqual(filters, {
    focusId: '42',
    q: 'vendor',
    status: 'active',
    role: 'vendor',
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    sortBy: 'email',
    sortDirection: 'asc',
  });
  assert.equal(updateUserManagementQuery('?focus=42&tab=users', filters),
    'focus=42&tab=users&q=vendor&status=active&role=vendor&dateFrom=2026-01-01&dateTo=2026-01-31&sortBy=email&sortDirection=asc');
});

test('user-list API params exclude UI-only focus state and match the strict backend query schema', () => {
  const filters = parseUserManagementQuery('?focus=42&tab=users&role=provider');
  assert.deepEqual(buildUserManagementRequestParams(1, 20, {
    ...filters,
    q: filters.q || filters.focusId,
  }), {
    page: 1,
    pageSize: 20,
    q: '42',
    role: 'provider',
    sortBy: 'created_at',
    sortDirection: 'desc',
  });
});

test('create-user validation reports required, format, password, and phone errors', () => {
  const errors = validateCreateUserForm({
    ...validForm,
    full_name: ' ',
    email: 'not-an-email',
    phone: '12x',
    password: 'weak',
    confirm_password: 'different',
    role_id: '',
  }, key);

  assert.deepEqual(errors, {
    full_name: 'adminUserFullNameRequired',
    email: 'adminUserEmailInvalid',
    phone: 'adminUserPhoneInvalid',
    password: 'adminUserPasswordRequirements',
    confirm_password: 'adminUserPasswordMismatch',
    role_id: 'adminUserAccountTypeRequired',
  });
});

test('create-user validation requires a phone and accepts an optional FID number', () => {
  assert.deepEqual(validateCreateUserForm({ ...validForm, fid_number: '' }, key, ['2', '3', '4']), {});
  assert.deepEqual(validateCreateUserForm({ ...validForm, phone: '' }, key, ['2', '3', '4']), {
    phone: 'adminUserPhoneRequired',
  });
});

test('create-user validation matches backend phone normalization and account field limits', () => {
  for (const phone of ['0912345678', '251912345678', '+251912345678', '+12025550123']) {
    assert.equal(validateCreateUserForm({ ...validForm, phone }, key, ['4']).phone, undefined);
  }
  for (const phone of ['12025550123', '+25191234567', '+12025550123456789']) {
    assert.equal(validateCreateUserForm({ ...validForm, phone }, key, ['4']).phone, 'adminUserPhoneInvalid');
  }
  assert.deepEqual(validateCreateUserForm({
    ...validForm,
    full_name: 'N'.repeat(161),
    email: `${'a'.repeat(245)}@example.test`,
    role_id: '4',
    business_name: 'B'.repeat(161),
  }, key, ['4'], [{ id: '4', name: 'Provider' }]), {
    full_name: 'adminUserFullNameTooLong',
    email: 'adminUserEmailTooLong',
    business_name: 'adminUserBusinessNameTooLong',
    category_id: 'adminUserCategoryRequired',
  });
});

test('administrator creation excludes the administrator role while allowing customer accounts', () => {
  const errors = validateCreateUserForm({ ...validForm, role_id: '5' }, key, ['2', '3', '4']);
  assert.deepEqual(errors, { role_id: 'adminUserRoleNotAllowed' });
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '2' }, key, ['2', '3', '4']), {});
});

test('role fields validate with localized messages', () => {
  const errors = validateCreateUserForm({
    ...validForm,
    role_id: '5',
  }, (messageKey) => translate(messageKey, 'am'), ['2', '3', '4']);
  assert.match(errors.role_id, /ደንበኛ|የዝግጅት|ይምረጡ/);
});

test('provider account creation requires business details without requiring them for customers', () => {
  const roles = [
    { id: '2', name: 'Customer' },
    { id: '4', name: 'Provider' },
  ];
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '4' }, key, ['2', '4'], roles), {
    business_name: 'adminUserBusinessNameRequired',
    category_id: 'adminUserCategoryRequired',
  });
  assert.deepEqual(validateCreateUserForm({
    ...validForm,
    role_id: '4',
    business_name: 'Event Studio',
    category_id: '8',
  }, key, ['2', '4'], roles), {});
  assert.deepEqual(validateCreateUserForm({ ...validForm, role_id: '2' }, key, ['2', '4'], roles), {});
});

test('profile photo validation enforces supported image types and the 5 MB limit', () => {
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 1024 }, key), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/png', size: 5 * 1024 * 1024 }, key), '');
  assert.equal(validateProfilePhotoFile({ type: 'image/gif', size: 1024 }, key), 'adminUserInvalidFileType');
  assert.equal(validateProfilePhotoFile({ type: 'image/jpeg', size: 0 }, key), 'adminUserPhotoEmpty');
  assert.equal(validateProfilePhotoFile({ type: 'image/webp', size: 5 * 1024 * 1024 + 1 }, key), 'adminUserFileTooLarge');
  assert.equal(validateProfilePhotoFile(null, key), '');
});

test('new accounts can authenticate by email without an administrator-entered username', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(validForm, 'username'), false);
  assert.deepEqual(validateCreateUserForm(validForm, key, ['4']), {});
});

test('role validation rejects unauthorized administrator accounts', () => {
  for (const roleId of ['2', '3', '4']) {
    assert.equal(validateCreateUserForm({ ...validForm, role_id: roleId }, key, ['2', '3', '4']).role_id, undefined);
  }
  assert.equal(validateCreateUserForm({ ...validForm, role_id: '1' }, key, ['2', '3', '4']).role_id, 'adminUserRoleNotAllowed');
});

test('password validation accepts multibyte values within the bcrypt UTF-8 byte limit', () => {
  const password = `${'Ä'.repeat(12)}aA1`;
  const errors = validateCreateUserForm({
    ...validForm,
    password,
    confirm_password: password,
  }, key, ['4']);
  assert.deepEqual(errors, {});
});
