import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { resolveApiBaseUrl } from './src/api/apiUrl.js';

const i18nRuntimePath = fileURLToPath(new URL('./src/i18n', import.meta.url));
const frontendEnvDir = fileURLToPath(new URL('.', import.meta.url));

function loadEnvironmentWithoutApiUrlOverride(mode) {
  const inheritedApiUrl = process.env.VITE_API_URL;
  delete process.env.VITE_API_URL;

  try {
    return loadEnv(mode, frontendEnvDir, '');
  } finally {
    if (inheritedApiUrl !== undefined) {
      process.env.VITE_API_URL = inheritedApiUrl;
    }
  }
}

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production';
  const inheritedApiUrl = process.env.VITE_API_URL;
  const environment = loadEnvironmentWithoutApiUrlOverride(mode);

  // VITE_API_URL configuration:
  // - Development: use localhost http://127.0.0.1:4000/api from .env file
  // - Production: use deployed HTTPS URL (set via build env or default)
  let apiUrl;
  if (isProduction) {
    if (inheritedApiUrl) {
      try {
        apiUrl = resolveApiBaseUrl(inheritedApiUrl, true);
      } catch {
        apiUrl = environment.VITE_API_URL;
      }
    } else {
      apiUrl = environment.VITE_API_URL;
    }
  } else {
    // Development: loadEnv reads the frontend env files without a stale Windows override.
    apiUrl = environment.VITE_API_URL || 'http://127.0.0.1:4000/api';
  }

  const resolvedApiUrl = resolveApiBaseUrl(apiUrl, isProduction);
  const apiTarget = new URL(resolvedApiUrl).origin;

  return {
    plugins: [react({ jsxImportSource: '@eventflow/i18n' })],
    resolve: {
      alias: [{ find: '@eventflow/i18n', replacement: i18nRuntimePath }],
    },
    esbuild: {
      jsx: 'automatic',
      jsxImportSource: '@eventflow/i18n',
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-vendor';
            if (id.includes('/node_modules/lucide-react/')) return 'icon-vendor';
            if (id.includes('/node_modules/axios/')) return 'http-vendor';
            if (id.includes('/node_modules/socket.io-client/') || id.includes('/node_modules/engine.io-client/') || id.includes('/node_modules/engine.io-parser/')) return 'realtime-vendor';
            if (id.includes('/node_modules/leaflet/')) return 'map-vendor';
            if (id.includes('/node_modules/recharts/') || id.includes('/node_modules/recharts-scale/')) return 'recharts-vendor';
            if (id.includes('/node_modules/d3-')) return 'd3-vendor';
            if (id.includes('/node_modules/react-markdown/') || id.includes('/node_modules/remark-gfm/') || id.includes('/node_modules/rehype-highlight/') || id.includes('/node_modules/highlight.js/')) return 'markdown-vendor';
            if (id.includes('/src/i18n/') || id.endsWith('/src/language.js')) return 'translations';
            if (
              id.includes('/src/PublicNavigation.jsx')
              || id.includes('/src/AIChatWidget.jsx')
              || id.includes('/src/HomeHeroSlider.jsx')
              || id.includes('/src/HomepageSearch.jsx')
              || id.includes('/src/HomepageImage.jsx')
              || id.includes('/src/GlobalFooter.js')
              || id.includes('/src/ContactTopBar.js')
              || id.includes('/src/GuestRsvpPage.jsx')
              || id.includes('/src/components/Header/')
              || id.includes('/src/components/AuthLayout.jsx')
              || id.includes('/src/components/AuthCard.jsx')
              || id.includes('/src/components/RegistrationFormFields.jsx')
              || id.includes('/src/components/PasswordPolicyChecklist.jsx')
            ) return 'public-shell';
          },
        },
      },
    },
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/uploads': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/socket.io': {
          target: apiTarget,
          changeOrigin: true,
          ws: true,
        },
      },
    },
  };
});