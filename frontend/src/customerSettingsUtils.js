export function getPasswordStrength(password) {
  const value = String(password || '');
  const byteLength = new TextEncoder().encode(value).length;
  const checks = [
    value.length >= 12,
    byteLength <= 72,
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /\d/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ];
  const score = checks.filter(Boolean).length;
  const label = score <= 2 ? 'Weak' : score <= 4 ? 'Fair' : score === 5 ? 'Good' : 'Strong';
  return { score, label, valid: checks.every(Boolean) };
}

export function isSameSettingsObject(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}
