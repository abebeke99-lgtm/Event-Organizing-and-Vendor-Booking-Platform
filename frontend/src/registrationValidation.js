const PUBLIC_REGISTRATION_ROLES = new Set(['customer', 'provider']);
const REGISTRATION_PHONE_PATTERN = /^(?:09\d{8}|\+2519\d{8})$/;

export function isValidRegistrationPhone(value) {
  const phone = typeof value === 'string' ? value.trim().replace(/[\s().-]/g, '') : '';
  return REGISTRATION_PHONE_PATTERN.test(phone);
}

export function getRegistrationPasswordValidation(password) {
  const value = typeof password === 'string' ? password : '';
  const hasUppercase = /[A-Z]/.test(value);
  const hasLowercase = /[a-z]/.test(value);
  const hasNumber = /\d/.test(value);
  const meetsMinimumLength = value.length >= 8;
  const exceedsMaximumLength = value.length > 128 || new TextEncoder().encode(value).length > 72;
  const strength = Math.min(5, [
    meetsMinimumLength,
    value.length >= 12,
    hasUppercase && hasLowercase,
    hasNumber,
    /[^A-Za-z0-9]/.test(value),
  ].filter(Boolean).length);
  let errorKey = '';

  if (!value) errorKey = 'registrationPasswordRequired';
  else if (!meetsMinimumLength) errorKey = 'registrationPasswordMinimum';
  else if (exceedsMaximumLength) {
    errorKey = 'registrationPasswordTooLong';
  } else if (!hasUppercase || !hasLowercase || !hasNumber) errorKey = 'registrationPasswordRequirements';

  return {
    errorKey,
    strength,
  };
}

export function validateRegistrationForm(form) {
  const password = typeof form.password === 'string' ? form.password : '';
  const confirmPassword = typeof form.confirmPassword === 'string' ? form.confirmPassword : '';
  const passwordValidation = getRegistrationPasswordValidation(password);
  const email = typeof form.email === 'string' ? form.email.trim() : '';
  const fullName = typeof form.fullName === 'string' ? form.fullName.trim() : '';
  const accountType = typeof form.accountType === 'string' ? form.accountType.trim().toLowerCase() : '';
  const isCustomer = accountType === 'customer';

  return {
    fullName: !fullName
      ? isCustomer ? 'registrationFullNameRequired' : ''
      : fullName.length >= 2 ? '' : 'fullNameMinimum',
    email: !email
      ? 'registrationEmailRequired'
      : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'validEmailRequired',
    phone: isValidRegistrationPhone(form.phone) ? '' : 'validPhoneRequired',
    accountType: PUBLIC_REGISTRATION_ROLES.has(accountType) ? '' : 'accountTypeRequired',
    password: passwordValidation.errorKey,
    confirmPassword: !confirmPassword
      ? 'registrationConfirmPasswordRequired'
      : confirmPassword === password ? '' : 'passwordMismatch',
    acceptedTerms: form.acceptedTerms === true ? '' : 'termsAcceptanceRequired',
  };
}
