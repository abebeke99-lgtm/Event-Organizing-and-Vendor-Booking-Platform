export const GENERAL_SETTINGS_SECTIONS = [
  { id: 'platform', label: 'Platform info', title: 'Platform Information', keys: ['platform_name', 'platform_description', 'branding_logo_url', 'platform_locale', 'platform_currency', 'report_timezone'] },
  { id: 'office', label: 'Office location', title: 'Office Location', keys: ['office_name', 'support_address', 'office_latitude', 'office_longitude', 'office_directions_url'] },
  { id: 'contact', label: 'Contact', title: 'Contact Information', keys: ['support_email', 'support_phone', 'support_hours', 'social_links'] },
  { id: 'booking', label: 'Booking', title: 'Booking Settings', keys: ['booking_confirmation_workflow', 'booking_cancellation_cutoff_hours', 'booking_rescheduling_enabled', 'booking_reschedule_cutoff_hours'] },
  { id: 'vendors', label: 'Vendors', title: 'Vendor Settings', keys: ['vendor_require_category', 'vendor_require_city', 'vendor_require_description', 'vendor_verification_status'] },
  { id: 'payments', label: 'Payments', title: 'Payment Settings', keys: ['refund_request_window_days', 'currencies_in_use'] },
  { id: 'registration', label: 'Registration', title: 'Registration Settings', keys: ['public_registration_enabled', 'default_registration_role'] },
];

export function isGeneralSettingsSection(sectionId) {
  return GENERAL_SETTINGS_SECTIONS.some(({ id }) => id === sectionId);
}

export function getDefaultGeneralSettingsSection(statuses = {}) {
  return GENERAL_SETTINGS_SECTIONS.find(({ id }) => (
    statuses[id] === 'attention' || statuses[id] === 'not_configured'
  ))?.id || 'platform';
}

export function resolveGeneralSettingsSection(search, rememberedSection, statuses = {}) {
  const parameters = new URLSearchParams(search);
  if (parameters.has('section')) {
    const requestedSection = parameters.get('section');
    return isGeneralSettingsSection(requestedSection)
      ? requestedSection
      : getDefaultGeneralSettingsSection(statuses);
  }
  return isGeneralSettingsSection(rememberedSection)
    ? rememberedSection
    : getDefaultGeneralSettingsSection(statuses);
}

export function getGeneralSettingsSectionDirty(sectionId, settings, savedSettings) {
  const section = GENERAL_SETTINGS_SECTIONS.find(({ id }) => id === sectionId);
  return Boolean(section && settings && savedSettings && section.keys.some(
    (key) => JSON.stringify(settings[key]) !== JSON.stringify(savedSettings[key]),
  ));
}

export function getGeneralSettingsSectionForField(field) {
  return GENERAL_SETTINGS_SECTIONS.find(({ keys }) => keys.includes(field))?.id || null;
}

export function getGeneralSettingsStatusLabel(status) {
  if (status === 'configured') return 'Configured';
  if (status === 'attention') return 'Needs attention';
  return 'Not configured';
}
