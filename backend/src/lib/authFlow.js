import { createHash, randomBytes } from 'node:crypto';
import { getMainRoleName } from './rbac.js';

export function normalizeEmail(value = '') {
  return String(value ?? '').trim().toLowerCase();
}

export function isStrongPassword(password = '') {
  const value = String(password ?? '');
  return value.length >= 12
    && value.length <= 128
    && Buffer.byteLength(value, 'utf8') <= 72;
}

export function buildRoleRedirect(role = 'customer') {
  const mainRole = getMainRoleName(role);
  const map = {
    admin: '/admin/dashboard',
    provider: '/provider/dashboard',
    customer: '/customer/dashboard',
  };
  return map[mainRole] || '/customer/dashboard';
}

export function createSecureToken() {
  return randomBytes(24).toString('hex');
}

export function hashToken(token = '') {
  return createHash('sha256').update(String(token ?? '')).digest('hex');
}

export function safeAuthError() {
  return 'We could not sign you in with those credentials.';
}
