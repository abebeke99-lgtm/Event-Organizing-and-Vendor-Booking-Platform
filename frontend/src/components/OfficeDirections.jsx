import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Route, Search } from 'lucide-react';
import {
  calculateRoadRoute,
  getGoogleMapsRouteUrl,
  searchMapLocations,
} from '../officeLocationUtils.js';
import { translate, useLanguage } from '../language.js';

function formatRouteDistance(meters, language) {
  const numberFormat = new Intl.NumberFormat(language === 'am' ? 'am-ET' : 'en-US', {
    maximumFractionDigits: 1,
  });
  if (meters < 1000) return `${numberFormat.format(Math.round(meters))} m`;
  return `${numberFormat.format(meters / 1000)} km`;
}

function formatRouteDuration(seconds, language) {
  const numberFormat = new Intl.NumberFormat(language === 'am' ? 'am-ET' : 'en-US');
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${numberFormat.format(totalMinutes)} min`;
  return minutes
    ? `${numberFormat.format(hours)} hr ${numberFormat.format(minutes)} min`
    : `${numberFormat.format(hours)} hr`;
}

export default function OfficeDirections({ officeLocation, route, onRouteChange }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [originQuery, setOriginQuery] = useState('');
  const [originResults, setOriginResults] = useState([]);
  const [selectedOrigin, setSelectedOrigin] = useState(null);
  const [travelMode, setTravelMode] = useState('driving');
  const [searchLoading, setSearchLoading] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [searchMessageType, setSearchMessageType] = useState('status');
  const [routeError, setRouteError] = useState('');
  const searchAbort = useRef(null);
  const routeAbort = useRef(null);

  useEffect(() => () => {
    searchAbort.current?.abort();
    routeAbort.current?.abort();
  }, []);

  useEffect(() => {
    searchAbort.current?.abort();
    routeAbort.current?.abort();
    setOriginQuery('');
    setOriginResults([]);
    setSelectedOrigin(null);
    setSearchMessage('');
    setRouteError('');
    setRouteLoading(false);
    onRouteChange(null);
  }, [officeLocation.latitude, officeLocation.longitude, onRouteChange]);

  function cancelRouteCalculation() {
    routeAbort.current?.abort();
    routeAbort.current = null;
    setRouteLoading(false);
  }

  async function searchOrigin(event) {
    event.preventDefault();
    const query = originQuery.trim();
    if (query.length < 2) {
      setOriginResults([]);
      setSearchMessage(t('contactDirectionsOriginRequired'));
      setSearchMessageType('alert');
      return;
    }

    searchAbort.current?.abort();
    cancelRouteCalculation();
    const controller = new AbortController();
    searchAbort.current = controller;
    setSearchLoading(true);
    setOriginResults([]);
    setSelectedOrigin(null);
    setRouteError('');
    onRouteChange(null);
    setSearchMessage('');

    try {
      const results = await searchMapLocations(query, controller.signal, language);
      if (controller.signal.aborted) return;
      setOriginResults(results);
      setSearchMessage(results.length ? '' : t('contactDirectionsOriginNoResults'));
      setSearchMessageType('status');
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearchMessage(t('locationSearchFailed'));
      setSearchMessageType('alert');
    } finally {
      if (!controller.signal.aborted) setSearchLoading(false);
    }
  }

  function chooseOrigin(result) {
    cancelRouteCalculation();
    setSelectedOrigin(result);
    setOriginQuery(result.name || result.address);
    setOriginResults([]);
    setSearchMessage('');
    setRouteError('');
    onRouteChange(null);
  }

  async function calculateRoute() {
    if (!selectedOrigin) {
      setRouteError(t('contactDirectionsChooseOrigin'));
      return;
    }

    routeAbort.current?.abort();
    const controller = new AbortController();
    routeAbort.current = controller;
    setRouteLoading(true);
    setRouteError('');

    try {
      const result = await calculateRoadRoute({
        origin: selectedOrigin,
        destination: officeLocation,
        mode: travelMode,
      }, controller.signal, language);
      if (controller.signal.aborted) return;
      onRouteChange({
        ...result,
        mode: travelMode,
        origin: selectedOrigin,
        destination: {
          latitude: Number(officeLocation.latitude),
          longitude: Number(officeLocation.longitude),
        },
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setRouteError(error.code === 'NO_ROUTE'
        ? t('contactDirectionsNoRoute')
        : t('contactDirectionsRouteFailed'));
      onRouteChange(null);
    } finally {
      if (!controller.signal.aborted) setRouteLoading(false);
    }
  }

  const googleMapsRoute = selectedOrigin
    ? getGoogleMapsRouteUrl(selectedOrigin, officeLocation, travelMode)
    : '';
  const routeReady = Boolean(route && googleMapsRoute && !routeLoading);

  return (
    <section className="contact-directions-panel" aria-labelledby="contact-directions-title">
      <div className="contact-directions-heading">
        <div>
          <strong id="contact-directions-title">{t('contactDirectionsTitle')}</strong>
          <span>{t('contactDirectionsDescription')}</span>
        </div>
      </div>

      <div className="contact-directions-fields">
        <form className="contact-directions-origin-form" onSubmit={searchOrigin} role="search">
          <label htmlFor="contact-directions-origin">{t('contactDirectionsOrigin')}</label>
          <div className="contact-directions-origin-controls">
            <input
              id="contact-directions-origin"
              type="search"
              value={originQuery}
              placeholder={t('contactDirectionsOriginPlaceholder')}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => {
                searchAbort.current?.abort();
                searchAbort.current = null;
                setSearchLoading(false);
                setOriginQuery(event.target.value);
                setSelectedOrigin(null);
                setOriginResults([]);
                setSearchMessage('');
                setRouteError('');
                cancelRouteCalculation();
                onRouteChange(null);
              }}
            />
            <button type="submit" className="button secondary" disabled={searchLoading}>
              {searchLoading ? <span className="spinner" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
              <span>{searchLoading ? t('searching') : t('contactDirectionsSearchOrigin')}</span>
            </button>
          </div>
        </form>

        <label htmlFor="contact-directions-mode">
          <span>{t('contactDirectionsTravelMode')}</span>
          <select
            id="contact-directions-mode"
            value={travelMode}
            onChange={(event) => {
              setTravelMode(event.target.value);
              cancelRouteCalculation();
              setRouteError('');
              onRouteChange(null);
            }}
          >
            <option value="driving">{t('contactDirectionsDriving')}</option>
            <option value="walking">{t('contactDirectionsWalking')}</option>
            <option value="cycling">{t('contactDirectionsCycling')}</option>
          </select>
        </label>
      </div>

      {searchMessage && (
        <p className="contact-directions-error" role={searchMessageType}>
          {searchMessage}
        </p>
      )}
      {originResults.length > 0 && (
        <ul className="contact-directions-origin-results" aria-label={t('locationSearchResults')}>
          {originResults.map((result, index) => (
            <li key={`${result.latitude},${result.longitude},${index}`}>
              <button type="button" onClick={() => chooseOrigin(result)}>
                <strong>{result.name || result.address}</strong>
                <span>{result.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {selectedOrigin && (
        <div className="contact-location-selected">
          <strong>{t('contactDirectionsOriginSelected')}</strong>
          <span>{selectedOrigin.name || selectedOrigin.address}</span>
          {selectedOrigin.name && selectedOrigin.address && selectedOrigin.name !== selectedOrigin.address
            && <span>{selectedOrigin.address}</span>}
        </div>
      )}
      {routeError && <p className="contact-directions-error" role="alert">{routeError}</p>}
      {route && (
        <div className="contact-route-summary" role="status" aria-live="polite">
          <span><strong>{t('contactDirectionsDistance')}</strong>{formatRouteDistance(route.distanceMeters, language)}</span>
          <span><strong>{t('contactDirectionsTravelTime')}</strong>{formatRouteDuration(route.durationSeconds, language)}</span>
        </div>
      )}

      <div className="contact-directions-actions">
        <button
          type="button"
          className="button"
          disabled={!selectedOrigin || routeLoading}
          aria-busy={routeLoading}
          onClick={calculateRoute}
        >
          {routeLoading ? <span className="spinner" aria-hidden="true" /> : <Route size={16} aria-hidden="true" />}
          <span>{routeLoading ? t('contactDirectionsCalculating') : t('contactDirectionsCalculate')}</span>
        </button>
        {routeReady && (
          <a className="button secondary" href={googleMapsRoute} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} aria-hidden="true" />
            <span>{t('contactDirectionsOpenGoogleMaps')}</span>
          </a>
        )}
      </div>

    </section>
  );
}
