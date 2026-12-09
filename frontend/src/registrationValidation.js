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

export function validateRegistrationForm(form, passwordRules = null) {
  const password = typeof form.password === 'string' ? form.password : '';
  const passwordValidation = getRegistrationPasswordValidation(password);
  const email = typeof form.email === 'string' ? form.email.trim() : '';
  const fullName = typeof form.fullName === 'string' ? form.fullName.trim() : '';
  const confirmPassword = typeof form.confirmPassword === 'string' ? form.confirmPassword : '';

  return {
    fullName: !fullName
      ? 'registrationFullNameRequired'
      : fullName.length >= 2 ? '' : 'fullNameMinimum',
    email: !email
      ? 'registrationEmailRequired'
      : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? '' : 'validEmailRequired',
    phone: isValidRegistrationPhone(form.phone) ? '' : 'validPhoneRequired',
    password: passwordRules
      ? (() => {
          const length = Array.from(password).length;
          const bytes = new TextEncoder().encode(password).length;
          if (!password) return 'registrationPasswordRequired';
          if (length < passwordRules.minLength) return 'registrationPasswordMinimum';
          if (length > passwordRules.maxLength || bytes > 72) return 'registrationPasswordTooLong';
          if (passwordRules.requireUppercase && !/[A-Z]/.test(password)) return 'registrationPasswordRequirements';
          if (passwordRules.requireLowercase && !/[a-z]/.test(password)) return 'registrationPasswordRequirements';
          if (passwordRules.requireNumber && !/\d/.test(password)) return 'registrationPasswordRequirements';
          if (passwordRules.requireSpecial && !/[^A-Za-z0-9]/.test(password)) return 'registrationPasswordRequirements';
          return '';
        })()
      : passwordValidation.errorKey,
    confirmPassword: !confirmPassword
      ? 'registrationConfirmPasswordRequired'
      : confirmPassword === password
        ? ''
        : 'registrationConfirmPasswordMismatch',
    acceptedTerms: form.acceptedTerms === true ? '' : 'termsAcceptanceRequired',
  };
}
