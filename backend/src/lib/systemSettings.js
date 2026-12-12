import { z } from 'zod';

const sanitizeSettingString = (value) => value
  .normalize('NFKC')
  .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
  .trim();
const sanitizedString = (schema) => z.string().transform(sanitizeSettingString).pipe(schema);

const socialLinksSchema = z.string().transform((value, context) => {
  let links;
  try {
    links = JSON.parse(value);
  } catch {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter valid JSON.' });
    return z.NEVER;
  }

  const sanitizedLinks = Array.isArray(links) ? links.map((link) => {
    if (!link || typeof link !== 'object' || Array.isArray(link)) return link;
    return {
      ...link,
      label: typeof link.label === 'string' ? sanitizeSettingString(link.label) : link.label,
      url: typeof link.url === 'string' ? sanitizeSettingString(link.url) : link.url,
    };
  }) : links;
  const parsed = z.array(z.object({
    label: z.string().trim().min(1).max(40),
    url: z.string().url().max(500).refine((url) => /^https:\/\//i.test(url)),
  }).strict()).max(10).safeParse(sanitizedLinks);
  if (!parsed.success) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Social links must be an array of up to 10 label and HTTPS/HTTP URL pairs.' });
    return z.NEVER;
  }
  return JSON.stringify(parsed.data);
});

export const DEFAULT_SYSTEM_SETTINGS = Object.freeze({
  platform_name: 'EventHub',
  platform_description: 'Event organizing and vendor booking platform.',
  branding_logo_url: '',
  branding_favicon_url: '',
  platform_locale: 'en',
  platform_date_format: 'yyyy-MM-dd',
  support_email: 'bekelea906@gmail.com',
  support_phone: '+251986481821',
  support_address: '',
  support_hours: '',
  social_links: '[]',
  office_name: '',
  office_latitude: '',
  office_longitude: '',
  office_directions_url: '',
  public_registration_enabled: true,
  default_registration_role: 'customer',
  platform_status: 'open',
  maintenance_mode: false,
  maintenance_enabled: false,
  maintenance_message: 'We are performing scheduled maintenance. Please check back soon.',
  maintenance_start_at: '',
  maintenance_end_at: '',
  maintenance_updated_by: '',
  admin_session_timeout_minutes: 480,
  security_password_min_length: 12,
  security_password_max_length: 72,
  security_require_uppercase: true,
  security_require_lowercase: true,
  security_require_number: true,
  security_require_special: true,
  security_max_failed_login_attempts: 5,
  security_lockout_duration_minutes: 15,
  platform_currency: 'ETB',
  report_timezone: 'Africa/Addis_Ababa',
  dashboard_promo_image_url: '',
  dashboard_promo_title: '',
  dashboard_promo_description: '',
  dashboard_promo_button_label: '',
  dashboard_promo_button_url: '',
  currencies_in_use: '["ETB"]',
  vendor_verification_status: 'always',
  booking_cancellation_cutoff_hours: 24,
  booking_rescheduling_enabled: true,
  booking_reschedule_cutoff_hours: 24,
  booking_confirmation_workflow: 'vendor_acceptance',
  vendor_require_category: true,
  vendor_require_city: false,
  vendor_require_description: false,
  notify_admin_user_registrations: true,
  notify_admin_vendor_applications: true,
  notify_admin_complaints: true,
  refund_request_window_days: 30,
});

export const SYSTEM_PASSWORD_POLICY_KEYS = Object.freeze([
  'security_password_min_length',
  'security_password_max_length',
  'security_require_uppercase',
  'security_require_lowercase',
  'security_require_number',
  'security_require_special',
]);

const optionalAssetUrlSchema = z.union([
  z.literal(''),
  z.string().trim().url().max(500).refine((value) => /^https:\/\//i.test(value), 'Use an HTTPS asset URL.'),
]);
const officeDirectionsUrlSchema = z.union([
  z.literal(''),
  z.string().max(500).refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, 'Use a valid HTTPS directions URL.'),
]);
const dashboardPromoUrlSchema = z.union([
  z.literal(''),
  z.string().trim().max(500).refine((value) => {
    if (/^https:\/\//i.test(value)) {
      try {
        const url = new URL(value);
        return Boolean(url.hostname) && !url.username && !url.password;
      } catch {
        return false;
      }
    }
    return value.startsWith('/')
      && !value.startsWith('//')
      && !value.includes('\\')
      && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
  }, 'Use an HTTPS URL or an internal application path.'),
]);
const integerSetting = (maximum) => z.coerce.number().int().min(0).max(maximum);

export const SYSTEM_SETTING_SCHEMAS = Object.freeze({
  platform_name: sanitizedString(z.string().min(1).max(100)),
  platform_description: sanitizedString(z.string().max(500)),
  branding_logo_url: sanitizedString(optionalAssetUrlSchema),
  branding_favicon_url: sanitizedString(optionalAssetUrlSchema),
  platform_locale: sanitizedString(z.enum(['en', 'am'])),
  platform_date_format: sanitizedString(z.enum(['yyyy-MM-dd', 'dd/MM/yyyy', 'MM/dd/yyyy'])),
  support_email: sanitizedString(z.union([z.literal(''), z.string().email().max(254)])),
  support_phone: sanitizedString(z.string().max(40).refine(
    (value) => !value.trim() || /\d/.test(value),
    'Enter a valid Ethiopian phone number (+251..., 09..., or 07...).',
  ).transform((value) => {
    const digits = String(value).replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('251') && digits.length === 12) return `+${digits}`;
    if (/^(09|07)\d{8}$/.test(digits)) return `+251${digits.slice(1)}`;
    if (/^9\d{8}$/.test(digits)) return `+251${digits}`;
    return `+${digits}`;
  }).refine((value) => value === '' || /^\+[1-9]\d{7,14}$/.test(value), 'Enter a valid Ethiopian phone number (+251..., 09..., or 07...).')),
  support_address: sanitizedString(z.string().max(255)),
  support_hours: sanitizedString(z.string().max(255)),
  social_links: socialLinksSchema,
  office_name: sanitizedString(z.string().max(160)),
  office_latitude: z.union([z.literal(''), z.number().finite().min(-90).max(90)]),
  office_longitude: z.union([z.literal(''), z.number().finite().min(-180).max(180)]),
  office_directions_url: sanitizedString(officeDirectionsUrlSchema),
  public_registration_enabled: z.boolean(),
  default_registration_role: sanitizedString(z.enum(['customer'])),
  platform_status: sanitizedString(z.enum(['open', 'locked', 'maintenance'])),
  maintenance_mode: z.boolean(),
  maintenance_enabled: z.boolean(),
  maintenance_message: sanitizedString(z.string().min(1).max(300)),
  maintenance_start_at: sanitizedString(z.string().max(64).refine((value) => (
    value === '' || Number.isFinite(Date.parse(value))
  ), 'Enter a valid maintenance start time.')),
  maintenance_end_at: sanitizedString(z.string().max(64).refine((value) => (
    value === '' || Number.isFinite(Date.parse(value))
  ), 'Enter a valid maintenance end time.')),
  maintenance_updated_by: sanitizedString(z.string().max(20).regex(/^\d*$/, 'Maintenance actor ID must be numeric.')),
  admin_session_timeout_minutes: z.coerce.number().int().min(5).max(1440),
  security_password_min_length: z.coerce.number().int().min(8).max(64),
  security_password_max_length: z.coerce.number().int().min(8).max(72),
  security_require_uppercase: z.boolean(),
  security_require_lowercase: z.boolean(),
  security_require_number: z.boolean(),
  security_require_special: z.boolean(),
  security_max_failed_login_attempts: z.coerce.number().int().min(3).max(20),
  security_lockout_duration_minutes: z.coerce.number().int().min(1).max(1440),
  platform_currency: sanitizedString(z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter ISO currency code.')),
  dashboard_promo_image_url: sanitizedString(optionalAssetUrlSchema),
  dashboard_promo_title: sanitizedString(z.string().max(120)),
  dashboard_promo_description: sanitizedString(z.string().max(500)),
  dashboard_promo_button_label: sanitizedString(z.string().max(40)),
  dashboard_promo_button_url: sanitizedString(dashboardPromoUrlSchema),
  currencies_in_use: z.string().transform((value, context) => {
    let parsed;
    try { parsed = JSON.parse(value); } catch {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Currencies must be valid JSON.' });
      return z.NEVER;
    }
    const currencies = z.array(z.string().regex(/^[A-Z]{3}$/)).min(1).max(20).safeParse(parsed);
    if (!currencies.success) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Currencies must be three-letter ISO 4217 codes.' });
      return z.NEVER;
    }
    if (new Set(currencies.data).size !== currencies.data.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'Currency codes must be unique.' });
      return z.NEVER;
    }
    return JSON.stringify([...new Set(currencies.data)]);
  }),
  vendor_verification_status: sanitizedString(z.enum(['always', 'payouts_only', 'optional'])),
  report_timezone: sanitizedString(z.string().min(1).max(64).refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value }).format();
      return true;
    } catch {
      return false;
    }
  }, 'Enter a valid IANA timezone.')),
  booking_cancellation_cutoff_hours: integerSetting(8760),
  booking_rescheduling_enabled: z.boolean(),
  booking_reschedule_cutoff_hours: integerSetting(8760),
  booking_confirmation_workflow: sanitizedString(z.enum(['vendor_acceptance', 'administrator_approval'])),
  vendor_require_category: z.boolean(),
  vendor_require_city: z.boolean(),
  vendor_require_description: z.boolean(),
  notify_admin_user_registrations: z.boolean(),
  notify_admin_vendor_applications: z.boolean(),
  notify_admin_complaints: z.boolean(),
  refund_request_window_days: integerSetting(365),
});

export const systemSettingsPatchSchema = z.object(
  Object.fromEntries(Object.entries(SYSTEM_SETTING_SCHEMAS).map(([key, schema]) => [key, schema.optional()])),
).strict().superRefine((settings, context) => {
  if (settings.security_password_min_length !== undefined
    && settings.security_password_max_length !== undefined
    && settings.security_password_min_length > settings.security_password_max_length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['security_password_min_length'],
      message: 'Password minimum length cannot exceed its maximum length.',
    });
  }
  if (!Object.keys(settings).length) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'At least one supported setting is required.',
    });
  }
  const hasLatitude = Object.hasOwn(settings, 'office_latitude');
  const hasLongitude = Object.hasOwn(settings, 'office_longitude');
  if (hasLatitude !== hasLongitude
    || (hasLatitude && (settings.office_latitude === '') !== (settings.office_longitude === ''))) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['office_latitude'],
      message: 'Office latitude and longitude must both be configured or both be empty.',
    });
  }
  if (settings.platform_currency !== undefined && settings.currencies_in_use !== undefined) {
    let currencies = [];
    try {
      currencies = JSON.parse(settings.currencies_in_use);
    } catch {
      currencies = [];
    }
    if (!Array.isArray(currencies) || !currencies.includes(settings.platform_currency)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['currencies_in_use'],
        message: `Currencies in use must include the platform currency ${settings.platform_currency}.`,
      });
    }
  }
});

export function serializeSystemSettingValue(value) {
  return String(value);
}

export function parseStoredSystemSetting(key, value) {
  const schema = SYSTEM_SETTING_SCHEMAS[key];
  if (!schema) return undefined;
  let candidate = String(value ?? '');
  if (['office_latitude', 'office_longitude'].includes(key) && candidate !== '') {
    candidate = Number(value);
  }
  if ([
    'maintenance_mode',
    'maintenance_enabled',
    'public_registration_enabled',
    'booking_rescheduling_enabled',
    'vendor_require_category',
    'vendor_require_city',
    'vendor_require_description',
    'notify_admin_user_registrations',
    'notify_admin_vendor_applications',
    'notify_admin_complaints',
    'security_require_uppercase',
    'security_require_lowercase',
    'security_require_number',
    'security_require_special',
  ].includes(key)) {
    if ([true, 1, 'true', '1'].includes(value)) candidate = true;
    else if ([false, 0, 'false', '0'].includes(value)) candidate = false;
    else throw new Error(`Stored system setting "${key}" is invalid.`);
  }
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(`Stored system setting "${key}" is invalid.`);
  }
  return parsed.data;
}

export function mergeSystemSettings(rows = []) {
  const settings = { ...DEFAULT_SYSTEM_SETTINGS };
  for (const row of rows) {
    const key = String(row.setting_key || '');
    if (Object.hasOwn(SYSTEM_SETTING_SCHEMAS, key)) {
      settings[key] = parseStoredSystemSetting(key, row.setting_value);
    }
  }
  if ((settings.office_latitude === '') !== (settings.office_longitude === '')) {
    throw new Error('Stored office latitude and longitude must both be configured or both be empty.');
  }
  return settings;
}

export function validateSystemPassword(password, settings = DEFAULT_SYSTEM_SETTINGS) {
  if (typeof password !== 'string') return 'Password is required.';
  const length = Array.from(password).length;
  if (length < settings.security_password_min_length) {
    return `Password must contain at least ${settings.security_password_min_length} characters.`;
  }
  if (length > settings.security_password_max_length || Buffer.byteLength(password, 'utf8') > 72) {
    return `Password must contain no more than ${settings.security_password_max_length} characters and use at most 72 UTF-8 bytes.`;
  }
  const requiredChecks = [
    [settings.security_require_uppercase, /[A-Z]/, 'an uppercase letter'],
    [settings.security_require_lowercase, /[a-z]/, 'a lowercase letter'],
    [settings.security_require_number, /\d/, 'a number'],
    [settings.security_require_special, /[^A-Za-z0-9]/, 'a special character'],
  ];
  const missing = requiredChecks.filter(([required, pattern]) => required && !pattern.test(password));
  return missing.length
    ? `Password must include ${missing.map(([, , label]) => label).join(', ')}.`
    : '';
}

export function getSystemPasswordPolicyRules(settings = DEFAULT_SYSTEM_SETTINGS) {
  return {
    minLength: settings.security_password_min_length,
    maxLength: settings.security_password_max_length,
    requireUppercase: settings.security_require_uppercase,
    requireLowercase: settings.security_require_lowercase,
    requireNumber: settings.security_require_number,
    requireSpecial: settings.security_require_special,
  };
}

export async function loadSystemSettings(database, keys = Object.keys(SYSTEM_SETTING_SCHEMAS)) {
  const supportedKeys = keys.filter((key) => Object.hasOwn(SYSTEM_SETTING_SCHEMAS, key));
  if (!supportedKeys.length) return {};
  const isPostgres = database?.dialect === 'postgres';
  const placeholders = supportedKeys.map((_, index) => isPostgres ? `$${index + 1}` : '?').join(', ');
  const result = isPostgres
    ? await database.query(
        `SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN (${placeholders})`,
        supportedKeys,
      )
    : await database.execute(
        `SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN (${placeholders})`,
        supportedKeys,
      );
  const rows = isPostgres ? result.rows : result[0];
  return mergeSystemSettings(rows);
}

export function updateSystemSettingsCache(app, settings) {
  app.locals.systemSettings = { ...(app.locals.systemSettings || {}), ...settings };
  app.locals.platformSettingsCache = {
    values: app.locals.systemSettings,
    expiresAt: Date.now() + 1000,
  };
}
