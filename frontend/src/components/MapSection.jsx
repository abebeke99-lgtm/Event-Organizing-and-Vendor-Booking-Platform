import { useEffect, useState } from 'react';
import { translate, useLanguage } from '../language.js';
import { isValidOfficeCoordinates, getGoogleMapsLinks } from '../officeLocationUtils.js';
import './mapSection.css';
import GoogleOfficeMap from './GoogleOfficeMap.jsx';

const MapSection = ({ events = [] }) => {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [selectedEvent, setSelectedEvent] = useState(null);

  const renderMapForEvent = (event) => {
    if (!event?.city && !event?.venue) return null;
    const location = {
      latitude: event?.latitude,
      longitude: event?.longitude,
      city: event?.city,
      street_address: event?.venue || '',
    };
    if (!isValidOfficeCoordinates(location)) return null;
    return (
      <GoogleOfficeMap
        location={location}
        routeOrigin=""
        travelMode="driving"
        searchQuery=""
        searchOnly={false}
      />
    );
  };

  return (
    <section className="map-section" aria-label={t('eventMapSection')}>
      <div className="map-section-header">
        <h2>{t('eventMapTitle')}</h2>
        <p className="map-section-subtitle">{t('eventMapSubtitle')}</p>
      </div>

      <div className="map-section-content">
        {events.length === 0 ? (
          <p className="map-section-empty">{t('noEventsOnMap')}</p>
        ) : (
          events.map((event, index) => {
            const eventLocation = event.city || event.venue || '';
            const hasValidCoords = isValidOfficeCoordinates({
              latitude: event.latitude,
              longitude: event.longitude,
              city: event.city,
              street_address: event.venue || '',
            });

            return (
              <div
                key={index}
                className={`map-section-event ${selectedEvent?.id === event.id ? 'selected' : ''}`}
                onClick={() => setSelectedEvent(selectedEvent?.id === event.id ? null : event)}
                role="button"
                tabIndex={0}
                aria-label={event.title || t('event')}
                onFocus={() => setSelectedEvent(selectedEvent?.id === event.id ? null : event)}
              >
                <div className="map-event-image">
                  {event.cover_image_url ? (
                    <img
                      src={event.cover_image_url}
                      alt={event.title || t('event')}
                      loading="lazy"
                      className="event-image"
                    />
                  ) : (
                    <div className="event-placeholder">
                      <span className="placeholder-icon">📅</span>
                      <span className="placeholder-text">{t('eventPlaceholder')}</span>
                    </div>
                  )}
                </div>

                <div className="map-event-info">
                  <h3 className="event-title">{event.title || t('untitledEvent')}</h3>
                  <p className="event-meta">
                    {event.startDate && (
                      <span>{formatEventDate(event.startDate, language)}</span>
                    )}
                    {event.venue && (
                      <span>{t('at')}: {event.venue}</span>
                    )}
                  </p>
                </div>

                {hasValidCoords && (
                  <div className="map-event-location">
                    <GoogleOfficeMap
                      location={{
                        latitude: event.latitude,
                        longitude: event.longitude,
                        city: event.city,
                        street_address: event.venue || '',
                      }}
                      routeOrigin=""
                      travelMode="driving"
                      searchQuery=""
                      searchOnly={false}
                    />
                  </div>
                )}

                <div className="map-event-actions">
                  <a
                    href={getGoogleMapsLinks({
                      latitude: event.latitude,
                      longitude: event.longitude,
                      city: event.city,
                      street_address: event.venue || '',
                    }).view}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('viewOnMap')}
                  >
                    {t('viewOnMap')}
                  </a>
                  <span className="map-event-separator">|</span>
                  <a
                    href={getGoogleMapsLinks({
                      latitude: event.latitude,
                      longitude: event.longitude,
                      city: event.city,
                      street_address: event.venue || '',
                    }).directions}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={t('getDirections')}
                  >
                    {t('getDirections')}
                  </a>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
};

export default MapSection;

function formatEventDate(startDate, language) {
  const date = new Date(startDate);
  const options = {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  };
  return new Intl.DateTimeFormat(language === 'am' ? 'en-EG' : language, options).format(date);
}