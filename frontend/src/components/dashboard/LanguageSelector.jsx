import { useId } from 'react';
import { useLanguage, setLanguage, translate } from '../language.js';

function DashboardLanguageSelector({ showIcon = true }) {
  const language = useLanguage();
  const selectorId = useId();
  return (
    <span className="language-picker-wrap">
      <label className="language-picker" htmlFor={selectorId}>
        <span className="visually-hidden">{translate('languageLabel', language)}</span>
        {showIcon && <svg className="language-picker-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
          <rect width="60" height="30" fill="#012169" />
          <path d="M0 0 60 30M60 0 0 30" stroke="#fff" strokeWidth="6" />
          <path d="M0 0 60 30M60 0 0 30" stroke="#c8102e" strokeWidth="2" />
          <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
          <path d="M30 0v30M0 15h60" stroke="#c8102e" strokeWidth="6" />
        </svg>}
        {showIcon && <svg className="languages" size={16} aria-hidden="true" focusable="true"><path d="M30 5l9 6-9 6-9-6 9-6Z"/></svg>}
        <select
          id={selectorId}
          name="language"
          value={language}
          aria-label={translate('languageLabel', language)}
          onChange={(e) => setLanguage(e.target.value)}
          disabled={false}
        >
          <option value="en">English</option>
          <option value="am">አማርኛ</option>
        </select>
        <svg className="language-picker-flag" viewBox="0 0 60 30" aria-hidden="true" focusable="false">
          <rect width="60" height="10" fill="#078930" />
          <rect y="10" width="60" height="10" fill="#fcdd09" />
          <rect y="20" width="60" height="10" fill="#da121a" />
          <circle cx="30" cy="15" r="6" fill="#0f47af" />
          <path d="M30 9v12m-5-6h10m-8.5-4.2 7 8.4m0-8.4-7 8.4m0-8.4-7 8.4" stroke="#fcdd09" strokeWidth=".45" />
        </svg>
      </label>
    </span>
  );
}

export default DashboardLanguageSelector;