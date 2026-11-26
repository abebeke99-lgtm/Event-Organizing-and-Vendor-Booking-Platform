const PUBLIC_REGISTRATION_ROLES = new Set(['customer', 'organizer']);
const REGISTRATION_PHONE_PATTERN = /^(?:09\d{8}|\+2519\d{8})$/;

export function isValidRegistrationPhone(value) {
  const phone = typeof value === 'string' ? value.trim().replace(/[\s().-]/g, '') : '';
  return REGISTRATION_PHONE_PATTERN.test(phone);
}

export function getRegistrationPasswordValidation(password) {
  const value = typeof password === 'string' ? password : '';
  const requirements = [
    value.length >= 8,
    value.length <= 128,
    new TextEncoder().encode(value).length <= 72,
    /[A-Z]/.test(value),
    /[a-z]/.test(value),
    /\d/.test(value),
  ];
  let errorKey = '';

  if (!value) errorKey = 'registrationPasswordRequired';
  else if (value.length < 8) errorKey = 'registrationPasswordMinimum';
  else if (value.length > 128 || new TextEncoder().encode(value).length > 72) {
    errorKey = 'registrationPasswordTooLong';
  } else if (!requirements.every(Boolean)) errorKey = 'registrationPasswordRequirements';

  return {
    errorKey,
    strength: requirements.filter(Boolean).length,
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
