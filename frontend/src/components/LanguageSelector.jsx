import { useState } from 'react';
import apiClient from '../api/axios.js';
import { setLanguage, translate, useLanguage } from '../language.js';

export default function LanguageSelector({ user, isAdmin = false }) {
  const language = useLanguage();
  const [savingPreference, setSavingPreference] = useState(false);

  async function changeLanguage(nextLanguage) {
    setLanguage(nextLanguage);
    if (!user) return;

    const roles = Array.isArray(user.roles) ? user.roles : String(user.roles || '').split(',');
    const adminAccount = isAdmin || user.role === 'admin'
      || roles.some((roleName) => roleName.trim().toLowerCase() === 'admin');
    const endpoint = adminAccount ? '/admin/profile/language' : '/platform/preferences/language';

    setSavingPreference(true);
    try {
      await apiClient.patch(endpoint, { language: nextLanguage });
    } catch {
      if (import.meta.env.DEV) {
        console.warn('Could not save language preference to the backend; keeping the local selection.');
      }
    } finally {
      setSavingPreference(false);
    }
  }

  return (
    <span className="language-picker-wrap">
      <span
        className="language-picker"
        role="group"
        aria-label={translate('languageLabel', language)}
      >
        <button
          type="button"
          className={`language-option${language === 'en' ? ' is-selected' : ''}`}
          aria-label={translate('languageEnglish', language)}
          aria-pressed={language === 'en'}
          disabled={savingPreference}
          onClick={() => changeLanguage('en')}
        >
          EN
        </button>
        <button
          type="button"
          className={`language-option${language === 'am' ? ' is-selected' : ''}`}
          aria-label={translate('languageAmharic', language)}
          aria-pressed={language === 'am'}
          disabled={savingPreference}
          onClick={() => changeLanguage('am')}
        >
          AM
        </button>
      </span>
    </span>
  );
}
