import { translate } from './language.js';

export const INQUIRY_TYPES = [
  { value: 'general_inquiry', label: 'General Inquiry' },
  { value: 'event_booking_support', label: 'Event Booking Support' },
  { value: 'vendor_support', label: 'Vendor Support' },
  { value: 'service_request', label: 'Service Request' },
  { value: 'payment_billing', label: 'Payment and Billing' },
  { value: 'technical_support', label: 'Technical Support' },
  { value: 'account_assistance', label: 'Account Assistance' },
  { value: 'partnership_inquiry', label: 'Partnership Inquiry' },
  { value: 'feedback', label: 'Feedback' },
  { value: 'other', label: 'Other' },
];

export function normalizeContactForm(values = {}) {
  return {
    full_name: String(values.full_name ?? '').trim(),
    email: String(values.email ?? '').trim().toLowerCase(),
    phone: String(values.phone ?? '').trim(),
    message: String(values.message ?? '').trim(),
  };
}

export function validateContactForm(values = {}, language = 'en') {
  const normalized = normalizeContactForm(values);
  const errors = {};

  if (normalized.full_name.length < 2) {
    errors.full_name = translate('fullNameRequired', language);
  } else if (normalized.full_name.length > 160) {
    errors.full_name = translate('contactNameTooLong', language);
  }
  if (normalized.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.email)) {
    errors.email = translate('validEmailRequired', language);
  }
  if (normalized.phone && !/^[+\d().\-\s]*$/.test(normalized.phone)) {
    errors.phone = translate('invalidPhoneNumber', language);
  } else if (normalized.phone && normalized.phone.length > 40) {
    errors.phone = translate('phoneLengthError', language);
  }
  if (!normalized.message || normalized.message.length < 20 || normalized.message.length > 2500) {
    errors.message = translate('messageLengthError', language);
  }

  return { normalized, errors };
}

export function getContactSubmissionReference(response) {
  const reference = response?.data?.data?.reference;
  return response?.status === 201
    && response?.data?.success === true
    && typeof reference === 'string'
    && reference.trim()
    ? reference
    : '';
}

export function getContactSubmissionEmailStatus(response) {
  const email = response?.data?.data?.email;
  if (!email || typeof email !== 'object') return 'unknown';
  if (email.administrator === 'sent' && email.customer === 'sent') return 'sent';
  if (email.administrator === 'not_configured' && email.customer === 'not_configured') return 'not_configured';
  if (email.administrator === 'no_recipients') return 'no_recipients';
  return 'failed';
}

export function getContactSubmissionFieldErrors(details = []) {
  const fields = new Set(['full_name', 'email', 'phone', 'message']);
  if (!Array.isArray(details)) return {};

  return details.reduce((errors, detail) => {
    if (fields.has(detail?.field) && typeof detail.message === 'string') {
      errors[detail.field] = detail.message;
    }
    return errors;
  }, {});
}

export function buildContactInfo(settings = {}) {
  const configuredSocials = Array.isArray(settings.socials)
    ? settings.socials.filter((entry) => {
      if (!entry || typeof entry !== 'object' || !entry.label || !entry.url) return false;
      try {
        const url = new URL(entry.url);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
      } catch {
        return false;
      }
    })
    : [];
  const knownOrder = ['WhatsApp', 'Telegram', 'Facebook', 'LinkedIn', 'YouTube', 'X', 'Instagram'];
  const socialsByPlatform = new Map();
  const extras = [];
  configuredSocials.forEach((entry) => {
    const key = String(entry.label).trim().toLowerCase();
    if (knownOrder.some((label) => label.toLowerCase() === key)) {
      if (!socialsByPlatform.has(key)) socialsByPlatform.set(key, entry);
    } else {
      extras.push(entry);
    }
  });
  const socials = [
    ...knownOrder.flatMap((label) => {
      const entry = socialsByPlatform.get(label.toLowerCase());
      return entry ? [entry] : [];
    }),
    ...extras,
  ];

  return {
    email: String(settings.email ?? '').trim(),
    phone: String(settings.phone ?? '').trim(),
    address: String(settings.address ?? '').trim(),
    hours: String(settings.hours ?? '').trim(),
    socials,
  };
}
