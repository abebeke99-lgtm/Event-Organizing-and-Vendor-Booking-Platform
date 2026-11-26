import { useEffect, useRef, useState } from 'react';
import {
  getGoogleMapsEmbedUrl,
  getGoogleMapsRouteEmbedUrl,
  getGoogleMapsSearchEmbedUrl,
  isValidOfficeCoordinates,
} from '../officeLocationUtils.js';
import { translate, useLanguage } from '../language.js';

export default function GoogleOfficeMap({
  location,
  routeOrigin = '',
  travelMode = 'driving',
  searchQuery = '',
  searchOnly = false,
}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const mapElement = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let loadTimeout;

    if (!searchOnly && !isValidOfficeCoordinates(location)) {
      setLoading(false);
      setError(t('contactLocationInvalid'));
      return undefined;
    }

    setLoading(true);

    const iframe = document.createElement('iframe');
    iframe.title = t('eventhubLocationMap');
    iframe.allow = 'fullscreen';
    iframe.style.border = 'none';
    iframe.loading = 'eager';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.src = routeOrigin
      ? getGoogleMapsRouteEmbedUrl(routeOrigin, location, travelMode)
      : searchQuery
        ? getGoogleMapsSearchEmbedUrl(searchQuery)
        : searchOnly
          ? getGoogleMapsSearchEmbedUrl(searchQuery || 'Ethiopia')
          : getGoogleMapsEmbedUrl(location);
    if (!iframe.src) {
      setLoading(false);
      setError(t('contactLocationInvalid'));
      return undefined;
    }
    loadTimeout = window.setTimeout(() => {
      if (!cancelled) {
        setError(t('googleMapsLoadError'));
        setLoading(false);
      }
    }, 15000);
    iframe.onload = () => {
      window.clearTimeout(loadTimeout);
      if (!cancelled) {
        setError('');
        setLoading(false);
      }
    };
    iframe.onerror = () => {
      window.clearTimeout(loadTimeout);
      if (!cancelled) {
        setError(t('googleMapsLoadError'));
        setLoading(false);
      }
    };

    if (mapElement.current) {
      mapElement.current.innerHTML = '';
      mapElement.current.appendChild(iframe);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
      if (mapElement.current && iframe.parentNode) {
        mapElement.current.removeChild(iframe);
      }
    };
  }, [location, language, retryKey, routeOrigin, travelMode, searchQuery, searchOnly]);

  return (
    <div className="google-office-map" aria-label={t('eventhubLocationMap')}>
      <div ref={mapElement} className="google-office-map-canvas" />
      {loading && !error && (
        <div className="google-office-map-state" role="status">
          <span className="spinner" />{t('loadingMap')}
        </div>
      )}
      {error && (
        <div className="google-office-map-state google-office-map-error" role="alert">
          <span>{error}</span>
          <button type="button" className="button secondary small" onClick={() => {
            setError('');
            setLoading(true);
            setRetryKey((value) => value + 1);
          }}>{t('retry')}</button>
        </div>
      )}
    </div>
  );
}