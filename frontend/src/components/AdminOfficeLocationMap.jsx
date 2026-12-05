import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export default function AdminOfficeLocationMap({
  latitude,
  longitude,
  onCoordinatesChange,
  disabled = false,
}) {
  const elementRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const onCoordinatesChangeRef = useRef(onCoordinatesChange);
  useEffect(() => {
    onCoordinatesChangeRef.current = onCoordinatesChange;
  }, [onCoordinatesChange]);

  useEffect(() => {
    if (!elementRef.current) return undefined;
    const lat = Number(latitude);
    const lng = Number(longitude);
    const hasCoordinates = Number.isFinite(lat) && lat >= -90 && lat <= 90
      && Number.isFinite(lng) && lng >= -180 && lng <= 180;
    const center = hasCoordinates ? [lat, lng] : [9.0320, 38.7525];

    const map = L.map(elementRef.current, {
      zoomControl: true,
      scrollWheelZoom: !disabled,
    }).setView(center, hasCoordinates ? 16 : 12);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    const marker = L.marker(center, { draggable: !disabled }).addTo(map);
    markerRef.current = marker;
    marker.on('dragend', () => {
      if (disabled) return;
      const position = marker.getLatLng();
      onCoordinatesChangeRef.current?.(Number(position.lat.toFixed(6)), Number(position.lng.toFixed(6)));
    });

    if (!disabled) {
      map.on('click', (event) => {
        marker.setLatLng(event.latlng);
        onCoordinatesChangeRef.current?.(Number(event.latlng.lat.toFixed(6)), Number(event.latlng.lng.toFixed(6)));
      });
    }

    mapRef.current = map;
    const frame = window.requestAnimationFrame(() => map.invalidateSize());
    return () => {
      window.cancelAnimationFrame(frame);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [disabled]);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!map || !marker || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    marker.setLatLng([lat, lng]);
    map.panTo([lat, lng], { animate: true });
  }, [latitude, longitude]);

  return <div className="admin-office-map" ref={elementRef} aria-label="Interactive office location map" />;
}
