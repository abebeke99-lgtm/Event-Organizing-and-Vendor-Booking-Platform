import { useEffect, useState } from 'react';
import { formatOfficeAddress, getGoogleMapsLinks, isValidOfficeCoordinates } from './officeLocationUtils.js';
import GoogleOfficeMap from './components/GoogleOfficeMap.jsx';
import { translate, useLanguage } from './language.js';

const EMPTY_LOCATION = {
  office_name: 'EventHub Office',
  country: '',
  region: '',
  city: '',
  district: '',
  street_address: '',
  building_name: '',
  latitude: '',
  longitude: '',
  google_maps_url: '',
  is_published: false,
};

const fields = [
  ['office_name', 'officeName', true],
  ['country', 'country', true],
  ['region', 'regionState', true],
  ['city', 'city', true],
  ['district', 'district', false],
  ['street_address', 'streetAddress', true],
  ['building_name', 'buildingName', false],
  ['latitude', 'latitude', true, 'number'],
  ['longitude', 'longitude', true, 'number'],
  ['google_maps_url', 'googleMapsUrlOptional', false, 'url'],
];

function locationForForm(location) {
  return {
    ...EMPTY_LOCATION,
    ...location,
    latitude: location?.latitude === undefined || location?.latitude === null ? '' : String(location.latitude),
    longitude: location?.longitude === undefined || location?.longitude === null ? '' : String(location.longitude),
    is_published: location?.is_published === true,
  };
}

function validateLocation(location, t) {
  const errors = {};
  for (const [key, label, required] of fields) {
    if (required && !String(location[key] || '').trim()) errors[key] = `${t(label)} ${t('fieldRequired')}`;
  }
  if (!isValidOfficeCoordinates(location)) {
    errors.latitude = errors.latitude || t('latitudeInvalid');
    errors.longitude = errors.longitude || t('longitudeInvalid');
  }
  return errors;
}

export default function AdminOfficeLocationSettings({ api }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [location, setLocation] = useState(EMPTY_LOCATION);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [reloadKey, setReloadKey] = useState(0);
  const canPreview = isValidOfficeCoordinates(location);
  const previewLinks = getGoogleMapsLinks(location);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    api('/admin/location', { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setLocation(locationForForm(response?.data));
    }).catch((issue) => {
      if (issue.name !== 'AbortError' && !controller.signal.aborted) {
        setLoadError(issue.message || t('officeLocationLoadError'));
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, reloadKey]);

  function updateField(key, value) {
    setLocation((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => ({ ...current, [key]: '' }));
    setError('');
    setNotice('');
  }

  async function saveLocation(event) {
    event.preventDefault();
    const errors = validateLocation(location, t);
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;

    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await api('/admin/location', {
        method: 'PUT',
        body: JSON.stringify({
          ...location,
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
        }),
      });
      if (!response?.data) throw new Error('The saved office location response was invalid.');
      setLocation(locationForForm(response.data));
      setNotice(location.is_published
        ? t('officeLocationSavedPublished')
        : t('officeLocationSavedUnpublished'));
    } catch (issue) {
      setError(issue.message || 'Office location could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel system-settings-card office-location-settings">
    <h3>{t('officeLocationTitle')}</h3>
    <p className="settings-readonly-note">{t('officeLocationHelp')} {t('officeContactSettingsNote')}</p>
    {loading && <div className="loading" role="status"><span className="spinner" />{t('officeLocationLoading')}</div>}
    {!loading && loadError && <div className="alert error" role="alert">{loadError}<button type="button" className="text-link" onClick={() => setReloadKey((value) => value + 1)}>{t('retry')}</button></div>}
    {!loading && !loadError && <form className="system-settings-fields office-location-fields" onSubmit={saveLocation} noValidate>
      {fields.map(([key, label, required, type = 'text']) => (
        <label className="field" key={key}>
          <span>{t(label)}{required && ' *'}</span>
          <input
            name={key}
            type={type}
            min={key === 'latitude' ? '-90' : key === 'longitude' ? '-180' : undefined}
            max={key === 'latitude' ? '90' : key === 'longitude' ? '180' : undefined}
            step={type === 'number' ? 'any' : undefined}
            required={required}
            value={location[key] ?? ''}
            disabled={saving}
            onChange={(event) => updateField(key, event.target.value)}
            aria-invalid={Boolean(fieldErrors[key])}
            aria-describedby={fieldErrors[key] ? `office-location-${key}-error` : undefined}
          />
          {fieldErrors[key] && <small id={`office-location-${key}-error`} className="field-error">{fieldErrors[key]}</small>}
        </label>
      ))}
      <label className="settings-toggle office-location-publish">
        <span><strong>{t('publishOfficeLocation')}</strong><small>{t('publishOfficeLocationHelp')}</small></span>
        <input type="checkbox" checked={location.is_published} disabled={saving} onChange={(event) => updateField('is_published', event.target.checked)} />
      </label>
      {notice && <p className="alert success office-location-notice" role="status">{notice}</p>}
      {error && <p className="alert error office-location-notice" role="alert">{error}</p>}
      {canPreview && <div className="office-location-preview">
        <h4>{t('officeLocationPreview')}</h4>
        <GoogleOfficeMap location={location} />
        <p><strong>{location.office_name || t('eventhubOfficeName')}</strong>{formatOfficeAddress(location) && ` · ${formatOfficeAddress(location)}`}</p>
        <div className="office-location-preview-actions">
          <a href={previewLinks.view} target="_blank" rel="noopener noreferrer">{t('viewOnGoogleMaps')}</a>
          <a href={previewLinks.directions} target="_blank" rel="noopener noreferrer">{t('getDirections')}</a>
        </div>
      </div>}
      <div className="system-settings-actions">
        <button className="button" type="submit" disabled={saving}>{saving ? t('savingOfficeLocation') : t('saveOfficeLocation')}</button>
      </div>
    </form>}
  </section>;
}
