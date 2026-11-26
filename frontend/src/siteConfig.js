const viteEnvironment = typeof import.meta.env === 'undefined' ? {} : import.meta.env;

export const EVENTHUB_LOCATION = Object.freeze({
  address: String(viteEnvironment.VITE_EVENTHUB_ADDRESS || '').trim(),
  mapQuery: String(viteEnvironment.VITE_EVENTHUB_MAP_QUERY || '').trim(),
  directionsUrl: String(viteEnvironment.VITE_EVENTHUB_DIRECTIONS_URL || '').trim(),
});

export function getEventHubSocialEnvironment(environment = viteEnvironment) {
  return {
    VITE_TELEGRAM_URL: String(environment.VITE_TELEGRAM_URL || '').trim(),
    VITE_FACEBOOK_URL: String(environment.VITE_FACEBOOK_URL || '').trim(),
    VITE_WHATSAPP_URL: String(environment.VITE_WHATSAPP_URL || '').trim(),
    VITE_LINKEDIN_URL: String(environment.VITE_LINKEDIN_URL || '').trim(),
    VITE_YOUTUBE_URL: String(environment.VITE_YOUTUBE_URL || '').trim(),
  };
}
