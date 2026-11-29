import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { translate } from '../src/language.js';

const componentSource = await readFile(new URL('../src/AdminUserManagement.jsx', import.meta.url), 'utf8');
const componentCss = await readFile(new URL('../src/adminUserManagement.css', import.meta.url), 'utf8');

test('create-user form includes credentials and optional FID without username or manual digital ID fields', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /adminUserPassword/);
  assert.match(createForm, /adminUserConfirmPassword/);
  assert.match(createForm, /adminUserFidNumber/);
  assert.doesNotMatch(createForm, /username|um-digital-id-field|adminUserDigitalIdGenerated/);
  assert.match(createForm, /showPassword \? 'text' : 'password'/);
  assert.match(createForm, /adminUserCreateAccount/);
  assert.match(createForm, /adminUserServiceCategory/);
  assert.match(createForm, /adminUserBusinessName/);
  assert.match(createForm, /adminUserCancel/);
  assert.match(createForm, /maxLength: 160/);
  assert.match(createForm, /maxLength: 254/);
});

test('create-user form offers customer and provider roles but never administrator', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /roles\.map\(\(role\)/);
  assert.match(componentSource, /\['customer', 'provider'\]\.includes/);
  assert.match(componentSource, /roles\.map\(\(role\) => role\.id\)/);
  assert.doesNotMatch(createForm, /adminUserRoleadmin/);
});

test('create-account modal uses responsive grid styles and translated role/loading labels', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /um-modal um-create-modal/);
  assert.match(createForm, /um-create-form/);
  assert.match(createForm, /um-modal-close/);
  assert.match(createForm, /um-password-toggle/);
  assert.match(createForm, /um-profile-photo-uploader/);
  assert.match(createForm, /um-camera-capture/);
  assert.match(createForm, /adminUserCapturePhoto/);
  assert.match(createForm, /adminUserPersonalInformation/);
  assert.match(createForm, /adminUserAccountInformation/);
  assert.match(createForm, /adminUserAdditionalInformation/);
  assert.doesNotMatch(createForm, /um-digital-id-field/);
  assert.match(componentCss, /\.um-create-modal\{[^}]*width:min\(760px,calc\(100vw - 32px\)\)[^}]*max-height:90vh/);
  assert.match(componentCss, /\.um-create-form\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(componentCss, /\.um-create-form\{grid-template-columns:minmax\(0,1fr\)/);
  assert.equal(translate('adminUserChooseRole', 'en'), 'Choose a role');
  assert.equal(translate('adminUserChooseRole', 'am'), 'ሚና ይምረጡ');
  assert.ok(translate('adminUserCreating', 'en'));
  assert.ok(translate('adminUserCreating', 'am'));
});

test('create-account and invitation-management messages are localized in English and Amharic', () => {
  for (const key of [
    'adminUserCreateAccount',
    'adminUserBusinessName',
    'adminUserServiceCategory',
    'adminUserPassword',
    'adminUserConfirmPassword',
    'adminUserDigitalId',
    'adminUserChangePhoto',
    'adminUserCapturePhoto',
    'adminUserPhotoRequirements',
    'adminUserPersonalInformation',
    'adminUserAccountInformation',
    'adminUserAdditionalInformation',
    'adminUserFidNumber',
    'adminUserCreated',
    'adminUserPasswordMismatch',
    'adminUserInviteEmailFailed',
    'adminUserResendInvitation',
    'adminUserStatusInvited',
  ]) {
    assert.ok(translate(key, 'en'));
    assert.ok(translate(key, 'am'));
  }
});

test('invited accounts can be filtered separately from active and deactivated accounts', () => {
  assert.match(componentSource, /const userFilterStatusOptions = \['pending', \.\.\.statusOptions\]/);
  assert.match(componentSource, /userFilterStatusOptions\.map\(\(status\)/);
  assert.equal(translate('adminUserStatusPending', 'en'), 'Invited');
  assert.equal(translate('adminUserStatusPending', 'am'), 'ግብዣ ተልኳል');
});

test('delete confirmation wires safe callbacks, selected IDs, cancellation, and refresh', () => {
  assert.match(componentSource, /if \(typeof onDelete === 'function'\) onDelete\(user\)/);
  assert.match(componentSource, /if \(typeof onConfirmed === 'function'\) onConfirmed\(user\.id\)/);
  assert.match(componentSource, /onDelete: openDeleteConfirmation/);
  assert.match(componentSource, /onConfirmed: deleteUser/);
  assert.match(componentSource, /className: 'um-backdrop'/);
  assert.match(componentSource, /apiClient\.delete\(`\/admin\/users\/\$\{id\}`\)/);
  assert.match(componentSource, /deletionInFlight\.current/);
  assert.match(componentSource, /if \(!busy\) setDeleteUserTarget\(null\)/);
  assert.match(componentSource, /setNotice\(translate\('adminUserDeleted'\)\)/);
  assert.match(componentSource, /loadUsers\(nextPage, filters, pagination\.pageSize\)/);
  assert.match(componentSource, /setError\(issue\.message \|\| translate\('adminUserDeleteFailed'\)\)/);
});
