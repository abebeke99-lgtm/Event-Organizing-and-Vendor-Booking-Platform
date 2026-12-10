import { useState } from 'react';
import { translate, useLanguage } from '../language.js';
import { CalendarDays, ChartNoAxesCombined, UsersRound } from 'lucide-react';
import BrandLogo from './common/BrandLogo.jsx';

import authBackground from '../assets/auth-bg.jpg';

export default function AuthLayout({
  children,
  languageSelector,
  showBrandingContent = true,
  showBackgroundImage = true,
  showPanelLogo = true,
  className = '',
  heroTitle,
  heroSubtitle,
  heroDescription,
  heroFeatures,
  trustText,
}) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [imageUnavailable, setImageUnavailable] = useState(false);

  return (
    <main className={`auth-layout min-h-screen grid grid-cols-1 lg:grid-cols-2 bg-surface-page ${className}${imageUnavailable ? ' auth-layout-image-unavailable' : ''}`.trim()}>
      {languageSelector && <div className="auth-layout-language absolute right-4 top-4 z-20 sm:right-6 sm:top-6">{languageSelector}</div>}
      <section
        className="auth-layout-panel relative hidden min-h-[320px] overflow-hidden p-8 text-white lg:flex lg:flex-col lg:justify-between"
        aria-label={showBrandingContent ? t('authBranding') : undefined}
        aria-hidden={!showBrandingContent}
      >
        {showBackgroundImage && !imageUnavailable && (
          <img
            className="auth-layout-photo"
            src={authBackground}
            alt=""
            aria-hidden="true"
            onError={() => setImageUnavailable(true)}
          />
        )}
        {showBrandingContent && <>
          {showPanelLogo && <div className="auth-panel-logo">
            <div className="auth-panel-brand">
              <img src="/eventhub-symbol.png" alt="" aria-hidden="true"/>
              <span><strong>EventHub</strong><small>Plan. Book. Celebrate.</small></span>
            </div>
          </div>}
          <div className="auth-panel-copy">
            <h2>{heroTitle || t('authHeroTitle')}</h2>
            <p>{heroSubtitle || t('authHeroSubtitle')}</p>
            {heroDescription && <p className="auth-panel-description">{heroDescription}</p>}
            <ul className="auth-panel-features" aria-label={t('authFeaturesLabel')}>
              {(heroFeatures || [
                t('authFeatureVenues'),
                t('authFeatureVendors'),
                t('authFeatureGuests'),
              ]).map((feature, index) => {
                const FeatureIcon = typeof feature === 'string'
                  ? [CalendarDays, UsersRound, ChartNoAxesCombined][index % 3]
                  : feature.icon;
                const label = typeof feature === 'string' ? feature : feature.label;
                return <li key={label}>
                  {FeatureIcon && <span className="auth-feature-icon"><FeatureIcon size={20} aria-hidden="true"/></span>}
                  <span>{label}</span>
                </li>;
              })}
            </ul>
          </div>
          <div className="auth-trust-card">
            <span className="auth-trust-mark" aria-hidden="true">✓</span>
            <span>{trustText || t('authTrustText')}</span>
          </div>
        </>}
      </section>
      <div className="auth-layout-content flex items-center justify-center p-4 sm:p-6 md:p-10">{children}</div>
    </main>
  );
}
