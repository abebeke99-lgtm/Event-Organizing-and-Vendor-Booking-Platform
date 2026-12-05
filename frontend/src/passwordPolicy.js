function utf8ByteLength(value) {
  return new TextEncoder().encode(value).length;
}

export function getPasswordPolicyChecks(password, rules) {
  if (!rules) return [];
  const value = typeof password === 'string' ? password : '';
  const length = Array.from(value).length;
  return [
    { key: 'minimum', label: `At least ${rules.minLength} characters`, passed: length >= rules.minLength },
    {
      key: 'maximum',
      label: `No more than ${rules.maxLength} characters and 72 UTF-8 bytes`,
      passed: length <= rules.maxLength && utf8ByteLength(value) <= 72,
    },
    { key: 'uppercase', label: 'An uppercase letter', passed: !rules.requireUppercase || /[A-Z]/.test(value) },
    { key: 'lowercase', label: 'A lowercase letter', passed: !rules.requireLowercase || /[a-z]/.test(value) },
    { key: 'number', label: 'A number', passed: !rules.requireNumber || /\d/.test(value) },
    { key: 'special', label: 'A special character', passed: !rules.requireSpecial || /[^A-Za-z0-9]/.test(value) },
  ];
}

export function assessPasswordStrength(password, rules) {
  if (!rules) return { label: 'Unavailable', tone: 'neutral' };
  const checks = getPasswordPolicyChecks(password, rules);
  const meetsPolicy = checks.every((check) => check.passed);
  const recommendedRulesEnabled = rules.minLength >= 12
    && rules.requireUppercase
    && rules.requireLowercase
    && rules.requireNumber
    && rules.requireSpecial;
  if (meetsPolicy && recommendedRulesEnabled) return { label: 'Strong', tone: 'strong' };
  if (meetsPolicy || checks.filter((check) => check.passed).length >= 4) {
    return { label: 'Fair', tone: 'fair' };
  }
  return { label: 'Weak', tone: 'weak' };
}
