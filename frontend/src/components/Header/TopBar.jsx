import { useEffect, useRef, useState } from 'react';
import { Facebook, Instagram, Linkedin, Mail, MessageCircle, Phone, Send, Youtube, ChevronDown } from 'lucide-react';
import { getTopBarSocialLinks } from '../../socialLinks.js';

const viteEnvironment = typeof import.meta.env === 'undefined' ? {} : import.meta.env;

const SOCIAL_ICONS = {
  facebook: { label: 'Facebook', Icon: Facebook },
  telegram: { label: 'Telegram', Icon: Send },
  youtube: { label: 'YouTube', Icon: Youtube },
  linkedin: { label: 'LinkedIn', Icon: Linkedin },
  whatsapp: { label: 'WhatsApp', Icon: MessageCircle },
  instagram: { label: 'Instagram', Icon: Instagram },
};

export default function TopBar({ language: languageProp, onLanguageChange, environment = viteEnvironment }) {
  const configuredSocialLinks = new Map(
    getTopBarSocialLinks(environment).map((item) => [item.id, item.url]),
  );
  configuredSocialLinks.set('whatsapp', 'https://wa.me/251986481821');
  const socialIds = ['telegram', 'facebook', 'whatsapp', 'linkedin', 'youtube'];
  const socialLinks = socialIds.map((id) => ({
    id,
    url: configuredSocialLinks.get(id) || null,
  }));
  const [language, setLanguage] = useState(() => {
    try {
      return localStorage.getItem('eventhub-language') || languageProp || 'en';
    } catch {
      return languageProp || 'en';
    }
  });
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    try {
      localStorage.setItem('eventhub-language', language);
    } catch {
      // ignore storage errors
    }
    if (typeof onLanguageChange === 'function') onLanguageChange(language);
  }, [language, onLanguageChange]);

  useEffect(() => {
    function onClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        menuRef.current?.querySelector('button')?.focus();
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const languageLabel = language === 'am' ? 'አማርኛ' : 'English';
  const flag = language === 'am' ? '🇪🇹' : '🇬🇧';

  return (
    <div className="eventhub-topbar">
      <div className="eventhub-topbar-inner">
        <div className="eventhub-topbar-left">
          <div className="eventhub-topbar-contact">
            <a className="eventhub-contact-link" href="tel:+251986481821" aria-label="Phone +251 986 481821">
              <Phone size={16} aria-hidden="true" />
              <span>+251 986 481821</span>
            </a>
            <a className="eventhub-contact-link" href="mailto:abebeke99@gmail.com" aria-label="Email abebeke99@gmail.com">
              <Mail size={16} aria-hidden="true" />
              <span className="eventhub-email-text">abebeke99@gmail.com</span>
            </a>
          </div>
          {socialLinks.length > 0 && (
            <ul className="eventhub-topbar-socials" aria-label="Social media links">
              {socialLinks.map((item) => {
                const social = SOCIAL_ICONS[item.id];
                if (!social) return null;
                const Icon = social.Icon;
                if (!item.url) return (
                  <li key={item.id}>
                    <span
                      className={`eventhub-social-link eventhub-social-${item.id} eventhub-social-unconfigured`}
                      role="img"
                      aria-label={`${social.label}, official profile not configured`}
                      aria-disabled="true"
                      title={`${social.label}, official profile not configured`}
                    >
                      <Icon size={18} aria-hidden="true" />
                    </span>
                  </li>
                );
                return (
                  <li key={item.id}>
                    <a
                      className={`eventhub-social-link eventhub-social-${item.id}`}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={social.label}
                      title={social.label}
                    >
                      <Icon size={18} aria-hidden="true" />
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="eventhub-topbar-right">
          <div className="eventhub-language-picker-wrap" ref={menuRef}>
            <button
              type="button"
              className="eventhub-language-trigger"
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              <span className="eventhub-flag" aria-hidden="true">{flag}</span>
              <span>{languageLabel}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
            {open && (
              <ul className="eventhub-language-menu" role="menu">
                <li role="none">
                  <button type="button" role="menuitemradio" aria-checked={language === 'en'} onClick={() => { setLanguage('en'); setOpen(false); }}>🇬🇧 English</button>
                </li>
                <li role="none">
                  <button type="button" role="menuitemradio" aria-checked={language === 'am'} onClick={() => { setLanguage('am'); setOpen(false); }}>🇪🇹 አማርኛ</button>
                </li>
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
