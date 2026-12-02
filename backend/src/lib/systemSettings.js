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
    url: z.string().url().max(500).refine((url) => /^https?:\/\//i.test(url)),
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
  platform_locale: 'en',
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
  maintenance_message: 'We are performing scheduled maintenance. Please check back soon.',
  platform_currency: 'ETB',
  report_timezone: 'Africa/Addis_Ababa',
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

const optionalHttpsUrlSchema = z.union([
  z.literal(''),
  z.string().trim().url().max(500).refine((value) => /^https:\/\//i.test(value), 'Use an HTTPS logo URL.'),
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
const integerSetting = (maximum) => z.coerce.number().int().min(0).max(maximum);

export const SYSTEM_SETTING_SCHEMAS = Object.freeze({
  platform_name: sanitizedString(z.string().min(1).max(100)),
  platform_description: sanitizedString(z.string().max(500)),
  branding_logo_url: sanitizedString(optionalHttpsUrlSchema),
  platform_locale: sanitizedString(z.enum(['en', 'am'])),
  support_email: sanitizedString(z.union([z.literal(''), z.string().email().max(254)])),
  support_phone: sanitizedString(z.string().max(40).regex(/^[+\d().\-\s]*$/, 'Enter a valid phone number.')),
  support_address: sanitizedString(z.string().max(255)),
  support_hours: sanitizedString(z.string().max(255)),
  social_links: socialLinksSchema,
  office_name: sanitizedString(z.string().max(160)),
  office_latitude: z.union([z.literal(''), z.number().finite().min(-90).max(90)]),
  office_longitude: z.union([z.literal(''), z.number().finite().min(-180).max(180)]),
  office_directions_url: sanitizedString(officeDirectionsUrlSchema),
  public_registration_enabled: z.boolean(),
  default_registration_role: sanitizedString(z.enum(['customer', 'provider'])),
  platform_status: sanitizedString(z.enum(['open', 'locked', 'maintenance'])),
  maintenance_mode: z.boolean(),
  maintenance_message: sanitizedString(z.string().min(1).max(1000)),
  platform_currency: sanitizedString(z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter ISO currency code.')),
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
    'public_registration_enabled',
    'booking_rescheduling_enabled',
    'vendor_require_category',
    'vendor_require_city',
    'vendor_require_description',
    'notify_admin_user_registrations',
    'notify_admin_vendor_applications',
    'notify_admin_complaints',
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
