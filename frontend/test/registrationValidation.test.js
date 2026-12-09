import assert from 'node:assert/strict';
import test from 'node:test';
import { getRegistrationPasswordValidation, isValidRegistrationPhone, validateRegistrationForm } from '../src/registrationValidation.js';

const validForm = {
  fullName: 'Hana Bekele',
  email: 'hana@example.test',
  phone: '0986481821',
  password: 'StrongPass123',
  confirmPassword: 'StrongPass123',
  acceptedTerms: true,
};

test('registration password validation matches the backend policy without requiring symbols', () => {
  assert.equal(getRegistrationPasswordValidation('').errorKey, 'registrationPasswordRequired');
  assert.equal(getRegistrationPasswordValidation('Short1').errorKey, 'registrationPasswordMinimum');
  for (const password of ['lowercase123', 'UPPERCASE123', 'NoNumberPass']) {
    assert.equal(getRegistrationPasswordValidation(password).errorKey, 'registrationPasswordRequirements');
  }
  assert.equal(getRegistrationPasswordValidation('StrongPass123').errorKey, '');
  assert.equal(getRegistrationPasswordValidation('Aaa1é'.repeat(15)).errorKey, 'registrationPasswordTooLong');
});

test('public Customer registration requires no role selector and a matching password confirmation', () => {
  const errors = validateRegistrationForm(validForm);
  assert.deepEqual(errors, {
    fullName: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    acceptedTerms: '',
  });
  assert.equal(Object.hasOwn(errors, 'accountType'), false);
  assert.equal(validateRegistrationForm({ ...validForm, confirmPassword: 'DifferentPass123' }).confirmPassword, 'registrationConfirmPasswordMismatch');
  assert.equal(validateRegistrationForm({ ...validForm, acceptedTerms: false }).acceptedTerms, 'termsAcceptanceRequired');
});

test('Customer registration requires a full name and email', () => {
  const errors = validateRegistrationForm({
    ...validForm,
    fullName: '',
    email: '',
  });
  assert.equal(errors.fullName, 'registrationFullNameRequired');
  assert.equal(errors.email, 'registrationEmailRequired');
  assert.equal(validateRegistrationForm({ ...validForm, fullName: 'A' }).fullName, 'fullNameMinimum');
  assert.equal(validateRegistrationForm({ ...validForm, email: 'invalid' }).email, 'validEmailRequired');
});

test('phone validation accepts only local or international Ethiopian mobile formats', () => {
  for (const phone of ['0986481821', '+251986481821']) {
    assert.equal(isValidRegistrationPhone(phone), true, phone);
  }
  for (const phone of ['', '123', '251986481821', '0786481821', '+251786481821', '+12025550134', '+0123456789']) {
    assert.equal(isValidRegistrationPhone(phone), false, phone);
    assert.equal(validateRegistrationForm({ ...validForm, phone }).phone, 'validPhoneRequired');
  }
});

test('password strength scores distinguish weak, fair, good, and strong values', () => {
  assert.equal(getRegistrationPasswordValidation('a').strength, 0);
  assert.equal(getRegistrationPasswordValidation('abcdefgh1').strength, 2);
  assert.equal(getRegistrationPasswordValidation('Abcd1234').strength, 3);
  assert.equal(getRegistrationPasswordValidation('Abcdefgh1234').strength, 4);
  assert.equal(getRegistrationPasswordValidation('Abcdefgh1234!').strength, 5);
});
