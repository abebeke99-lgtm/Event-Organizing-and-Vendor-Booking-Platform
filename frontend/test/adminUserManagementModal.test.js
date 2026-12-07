import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { translate } from '../src/language.js';

const componentSource = await readFile(new URL('../src/AdminUserManagement.jsx', import.meta.url), 'utf8');
const componentCss = await readFile(new URL('../src/adminUserManagement.css', import.meta.url), 'utf8');

test('create-user form confirms the password without requiring email verification', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /adminUserPassword/);
  assert.match(createForm, /confirm_password/);
  assert.match(createForm, /adminUserConfirmPassword/);
  assert.match(createForm, /adminUserAdminCreatedAccountPolicy/);
  assert.doesNotMatch(createForm, /adminUserInvitationPolicy|verification/i);
  assert.doesNotMatch(createForm, /adminUserUsername|set-password|setupUrl/i);
  assert.match(createForm, /adminUserFidNumber/);
  assert.match(createForm, /adminUserRole/);
  assert.doesNotMatch(createForm, /password_hash|setupUrl|set-password|um-digital-id-field|adminUserDigitalIdGenerated/i);
  assert.doesNotMatch(createForm, /adminUserBusinessName|adminUserServiceCategory|business_name|category_id/);
  assert.match(componentSource, /adminUserCreated/);
  assert.match(createForm, /adminUserCancel/);
  assert.match(createForm, /maxLength: 160/);
  assert.match(createForm, /maxLength: 254/);
});

test('create-user form offers only canonical roles and gates Admin on backend assignability', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /roles\.map\(\(role\)/);
  assert.match(componentSource, /\['admin', 'customer', 'provider'\]\.includes/);
  assert.match(componentSource, /role\.is_assignable === true/);
  assert.match(componentSource, /roles\.map\(\(role\) => role\.id\)/);
  assert.match(componentSource, /name !== 'admin'/);
});

test('admin user creation succeeds without requiring an email-verification response', () => {
  const saveUser = componentSource.slice(
    componentSource.indexOf('async function saveUser'),
    componentSource.indexOf('function startStatusChange', componentSource.indexOf('async function saveUser')),
  );
  assert.match(saveUser, /apiClient\.post\('\/admin\/users', payload, requestOptions\)/);
  assert.match(saveUser, /setNotice\(translate\('adminUserCreated'\)\)/);
  assert.doesNotMatch(saveUser, /verificationSent|EMAIL_VERIFICATION_UNAVAILABLE|ACCOUNT_CREATED_VERIFICATION_EMAIL_FAILED/);
});

test('create-account modal uses the compact responsive layout and translated role/loading labels', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /um-modal um-create-modal/);
  assert.match(createForm, /um-create-form/);
  assert.match(createForm, /um-modal-close/);
  assert.match(createForm, /um-profile-photo-uploader/);
  assert.match(createForm, /um-camera-capture/);
  assert.match(createForm, /adminUserCapturePhoto/);
  assert.doesNotMatch(createForm, /um-digital-id-field/);
  assert.match(componentCss, /\.um-create-modal\{[^}]*width:min\(640px,calc\(100vw - 32px\)\)[^}]*max-height:88vh/);
  assert.match(componentCss, /\.um-create-modal\{[^}]*border-radius:20px/);
  assert.match(componentCss, /\.um-create-form\{display:grid;flex:1 1 auto;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(componentCss, /\.um-create-modal\{width:100%;max-height:92vh/);
  assert.match(componentCss, /\.um-create-form\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(componentCss, /--um-modal-field-height:44px/);
  assert.match(createForm, /adminUserCreateSubtitle/);
  assert.match(createForm, /'aria-modal': 'true'/);
  assert.equal(translate('adminUserChooseRole', 'en'), 'Choose a role');
  assert.equal(translate('adminUserChooseRole', 'am'), 'ሚና ይምረጡ');
  assert.ok(translate('adminUserCreating', 'en'));
  assert.ok(translate('adminUserCreating', 'am'));
});

test('create-account modal keeps concise password guidance and the security notice', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.doesNotMatch(createForm, /adminUserPasswordStrength|adminUserPasswordCheck|adminUserGenerateSecurePassword|adminUserCopyPassword/);
  assert.match(createForm, /adminUserPasswordRequirements/);
  assert.match(createForm, /adminUserAdminCreatedAccountPolicy/);
  assert.match(createForm, /adminUserPasswordsMatch/);
  assert.match(createForm, /adminUserDiscardChangesConfirm/);
  assert.match(createForm, /initialFormRef/);
});

test('camera teardown ignores interrupted video playback and avoids setting errors after unmount', () => {
  const createForm = componentSource.slice(
    componentSource.indexOf('function UserModal'),
    componentSource.indexOf('function ActionModal'),
  );
  assert.match(createForm, /video\.play\(\)\.catch\(\(issue\) => \{/);
  assert.match(createForm, /issue\?\.name === 'AbortError' \|\| !mountedRef\.current/);
});

test('create-account and invitation-management messages are localized in English and Amharic', () => {
  for (const key of [
    'adminUserPassword',
    'adminUserAdminCreatedAccountPolicy',
    'adminUserChangePhoto',
    'adminUserCapturePhoto',
    'adminUserPhotoRequirements',
    'adminUserFidNumber',
    'adminUserCreated',
    'adminUserInviteEmailFailed',
    'adminUserResendInvitation',
    'adminUserResendEmailGeneric',
    'adminUserResendVerificationFailed',
    'adminUserResendRateLimited',
    'adminUserVerificationUnavailable',
    'adminUserVerificationConfigurationMissing',
    'adminUserEmailVerified',
    'adminUserEmailUnverified',
    'adminUserStatusInvited',
    'adminUserCreateSubtitle',
    'adminUserPasswordRequirements',
    'adminUserPasswordsMatch',
    'adminUserDiscardChangesConfirm',
  ]) {
    assert.ok(translate(key, 'en'));
    assert.ok(translate(key, 'am'));
  }
  assert.match(componentSource, /verificationUnavailableMessage\(issue\)/);
  assert.match(componentSource, /issue\.missingConfiguration/);
});

test('user table shows verification state and a resend action only for unverified accounts', () => {
  assert.match(componentSource, /user\.email_verified === false && React\.createElement\('button'/);
  assert.match(componentSource, /onClick: \(\) => onResendVerification\(user\)/);
  assert.match(componentSource, /translate\('adminUserEmailUnverified'\)/);
  assert.match(componentSource, /translate\('adminUserEmailVerified'\)/);
  assert.match(componentSource, /translate\('adminUserEmailVerification'\)/);
  assert.match(componentSource, /onResendVerification: resendInvitation/);
  assert.match(componentSource, /autoComplete: 'new-password'/);
  assert.match(componentSource, /autoComplete: 'off'/);
});

test('verification-pending accounts can be filtered separately from active and deactivated accounts', () => {
  assert.match(componentSource, /const userFilterStatusOptions = \['pending', \.\.\.statusOptions\]/);
  assert.match(componentSource, /userFilterStatusOptions\.map\(\(status\)/);
  assert.equal(translate('adminUserStatusPending', 'en'), 'Verification pending');
  assert.equal(translate('adminUserStatusPending', 'am'), 'ማረጋገጫ በመጠባበቅ ላይ');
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
