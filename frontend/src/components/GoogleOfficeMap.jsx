import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { Search } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import {
  isValidOfficeCoordinates,
  searchMapLocations,
} from '../officeLocationUtils.js';
import { translate, useLanguage } from '../language.js';

export const DEFAULT_UNCONFIGURED_MAP_VIEW = {
  latitude: 9.145,
  longitude: 40.489673,
  latitudeDelta: 5.5,
};

const searchMarkerIcon = L.divIcon({
  className: 'eventhub-search-marker',
  html: '<span></span>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

const routeStartMarkerIcon = L.divIcon({
  className: 'eventhub-route-start-marker',
  html: '<span></span>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function getZoom(latitudeDelta) {
  const delta = Number(latitudeDelta);
  if (!Number.isFinite(delta) || delta <= 0) return 15;
  return Math.min(17, Math.max(4, Math.round(Math.log2(360 / Math.max(delta, 0.005)))));
}

export default function GoogleOfficeMap({
  location,
  searchQuery = '',
  searchOnly = false,
  searchEnabled = false,
  route = null,
  onViewFullMap,
  viewFullMapDisabled = false,
  viewFullMapDescribedBy,
  viewFullMapLabel,
}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const mapElement = useRef(null);
  const mapInstance = useRef(null);
  const routeLayer = useRef(null);
  const routeOriginMarker = useRef(null);
  const searchAbort = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [searchText, setSearchText] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchMessage, setSearchMessage] = useState('');
  const [searchMessageType, setSearchMessageType] = useState('status');
  const [selectedSearchLocation, setSelectedSearchLocation] = useState(null);
  const configuredLocation = isValidOfficeCoordinates(location) ? location : null;
  const mapLocation = useMemo(() => {
    const coordinateMatch = String(searchQuery || '').trim().match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
    const searchCoordinate = coordinateMatch
      ? {
        latitude: Number(coordinateMatch[1]),
        longitude: Number(coordinateMatch[2]),
        latitudeDelta: 0.01,
      }
      : null;

    if (selectedSearchLocation) return selectedSearchLocation;
    if (isValidOfficeCoordinates(searchCoordinate)) return searchCoordinate;
    if (configuredLocation) return configuredLocation;
    return searchOnly ? null : DEFAULT_UNCONFIGURED_MAP_VIEW;
  }, [configuredLocation, searchQuery, searchOnly, selectedSearchLocation]);
  const mapAvailable = Boolean(mapLocation);

  useEffect(() => {
    if (!mapLocation || !mapElement.current) {
      setLoading(false);
      setError('');
      return undefined;
    }

    setLoading(true);
    setError('');
    const map = L.map(mapElement.current, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: true,
      zoomAnimation: true,
      markerZoomAnimation: true,
      zoomSnap: 0.5,
    });
    mapInstance.current = map;
    map.setView(
      [Number(mapLocation.latitude), Number(mapLocation.longitude)],
      Number(mapLocation.zoom) || getZoom(mapLocation.latitudeDelta),
    );
    L.control.zoom({ position: 'bottomleft' }).addTo(map);

    const tiles = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    });
    tiles.on('loading', () => setLoading(true));
    tiles.on('load', () => {
      setLoading(false);
      setError('');
    });
    tiles.on('tileerror', () => {
      setLoading(false);
      setError(t('googleMapsLoadError'));
    });
    tiles.addTo(map);

    if (configuredLocation && !searchOnly) {
      L.marker([Number(configuredLocation.latitude), Number(configuredLocation.longitude)], {
        title: t('eventhubOffice'),
        alt: t('eventhubOffice'),
      }).addTo(map);
    }
    if (selectedSearchLocation) {
      L.marker([selectedSearchLocation.latitude, selectedSearchLocation.longitude], {
        icon: searchMarkerIcon,
        title: selectedSearchLocation.name,
        alt: selectedSearchLocation.name,
        zIndexOffset: 1000,
      }).addTo(map);
    }
    const resizeFrame = window.requestAnimationFrame(() => map.invalidateSize());
    return () => {
      window.cancelAnimationFrame(resizeFrame);
      tiles.off();
      map.remove();
      mapInstance.current = null;
      routeLayer.current = null;
      routeOriginMarker.current = null;
    };
  }, [configuredLocation, language, mapLocation, retryKey, searchOnly, selectedSearchLocation]);

  useEffect(() => {
    const map = mapInstance.current;
    if (!map) return undefined;

    routeLayer.current?.remove();
    routeOriginMarker.current?.remove();
    routeLayer.current = null;
    routeOriginMarker.current = null;
    if (!route || route.coordinates?.length < 2) return undefined;

    const routeLine = L.polyline(route.coordinates, {
      className: 'eventhub-route-line',
      color: '#5425e8',
      weight: 5,
      opacity: 0.88,
    }).addTo(map);
    routeLayer.current = routeLine;
    if (route.origin && isValidOfficeCoordinates(route.origin)) {
      routeOriginMarker.current = L.marker([route.origin.latitude, route.origin.longitude], {
        icon: routeStartMarkerIcon,
        title: route.origin.name || t('contactDirectionsOrigin'),
        alt: route.origin.name || t('contactDirectionsOrigin'),
        zIndexOffset: 900,
      }).addTo(map);
    }
    map.fitBounds(routeLine.getBounds(), {
      padding: [40, 40],
      maxZoom: 15,
      animate: true,
    });

    return () => {
      routeLine.remove();
      routeOriginMarker.current?.remove();
      if (routeLayer.current === routeLine) routeLayer.current = null;
      routeOriginMarker.current = null;
    };
  }, [language, route]);

  useEffect(() => () => searchAbort.current?.abort(), []);

  async function submitLocationSearch(event) {
    event.preventDefault();
    const query = searchText.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setSearchMessage(t('contactMapSearchRequired'));
      setSearchMessageType('alert');
      return;
    }

    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    setSearchLoading(true);
    setSearchResults([]);
    setSearchMessage('');

    try {
      const results = await searchMapLocations(query, controller.signal, language);
      if (controller.signal.aborted) return;
      setSearchResults(results);
      setSearchMessage(results.length ? '' : t('locationSearchNoResults'));
      setSearchMessageType('status');
    } catch (issue) {
      if (controller.signal.aborted) return;
      setSearchMessage(t('locationSearchFailed'));
      setSearchMessageType('alert');
    } finally {
      if (!controller.signal.aborted) setSearchLoading(false);
    }
  }

  function selectLocation(result) {
    setSelectedSearchLocation({
      ...result,
      latitudeDelta: 0.01,
      zoom: result.zoom || 15,
    });
    setSearchText(result.name || result.address);
    setSearchResults([]);
    setSearchMessage('');
  }

  return (
    <div className="google-office-map" aria-label={t('eventhubLocationMap')}>
      <div ref={mapElement} className="google-office-map-canvas" hidden={!mapAvailable} />
      {searchEnabled && mapAvailable && (
        <div className="google-office-map-search">
          <form className="google-office-map-search-form" onSubmit={submitLocationSearch} role="search">
            <label className="google-office-map-search-label" htmlFor="contact-map-search">
              {t('contactMapSearchLabel')}
            </label>
            <input
              id="contact-map-search"
              type="search"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={t('contactMapSearchPlaceholder')}
              maxLength={120}
              autoComplete="off"
              aria-describedby={searchMessage ? 'contact-map-search-message' : undefined}
            />
            <button type="submit" className="button" disabled={searchLoading}>
              {searchLoading
                ? <span className="spinner" aria-hidden="true" />
                : <Search size={16} aria-hidden="true" />}
              <span>{searchLoading ? t('searching') : t('search')}</span>
            </button>
          </form>
          {searchLoading && <p className="google-office-map-search-message" role="status">{t('searching')}</p>}
          {searchMessage && <p id="contact-map-search-message" className={`google-office-map-search-message ${searchMessageType}`} role={searchMessageType}>{searchMessage}</p>}
          {searchResults.length > 0 && (
            <ul className="google-office-map-search-results" aria-label={t('locationSearchResults')}>
              {searchResults.map((result, index) => (
                <li key={`${result.latitude},${result.longitude},${index}`}>
                  <button type="button" onClick={() => selectLocation(result)}>
                    <strong>{result.name || result.address}</strong>
                    <span>{result.address}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!loading && !error && mapAvailable && onViewFullMap && (
        <button
          type="button"
          className="button google-office-map-fullscreen"
          onClick={onViewFullMap}
          disabled={viewFullMapDisabled}
          aria-label={t('viewFullMap')}
          aria-describedby={viewFullMapDescribedBy}
        >
          {viewFullMapLabel || t('viewFullMap')}
        </button>
      )}
      {loading && mapAvailable && (
        <div className="google-office-map-state google-office-map-loading" role="status">
          <span className="spinner" />{t('loadingMap')}
        </div>
      )}
      {!loading && !error && !mapAvailable && (
        <div className="google-office-map-state google-office-map-empty" role="status">
          {t('searchMapToPreviewLocation')}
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
