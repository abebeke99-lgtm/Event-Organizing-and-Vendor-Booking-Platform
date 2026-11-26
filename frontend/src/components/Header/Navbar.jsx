import React, { useEffect, useRef, useState } from 'react';
import { Menu, Moon, Sun, User, UserPlus, X } from 'lucide-react';
import apiClient from '../../api/axios.js';
import cleanCategories from '../../utils/cleanCategories.js';
import NavDropdownComponent, { VendorCategoryMenu } from './NavDropdown.jsx';

const MENU_ITEMS = [
  { label: 'Home', path: '/', dropdown: false },
  { label: 'Find Vendors', path: '/vendors', dropdown: true, items: [
    { label: 'All Vendors', path: '/vendors' },
    { label: 'Top Rated', path: '/vendors?sort=top-rated' },
    { label: 'Near Me', path: '/vendors?filter=near-me' },
  ] },
  { label: 'Events', path: '/events', dropdown: true, items: [
    { label: 'Upcoming Events', path: '/events?filter=upcoming' },
    { label: 'Create Event', path: '/events/create' },
    { label: 'Past Events', path: '/events?filter=past' },
  ] },
  { label: 'Services', path: '/services', dropdown: true, items: [
    { label: 'Catering', path: '/services?category=catering' },
    { label: 'Photography', path: '/services?category=photography' },
    { label: 'Decoration', path: '/services?category=decoration' },
    { label: 'Music and DJ', path: '/services?category=music-dj' },
  ] },
  { label: 'Categories', path: '/categories', dropdown: true, items: [
    { label: 'Weddings', path: '/categories?filter=weddings' },
    { label: 'Birthdays', path: '/categories?filter=birthdays' },
    { label: 'Corporate', path: '/categories?filter=corporate' },
    { label: 'Conferences', path: '/categories?filter=conferences' },
  ] },
  { label: 'Discover', path: '/discover', dropdown: true, items: [
    { label: 'Blog', path: '/blog' },
    { label: 'Gallery', path: '/gallery' },
    { label: 'Testimonials', path: '/testimonials' },
  ] },
  { label: 'About Us', path: '/about', dropdown: true, items: [
    { label: 'Our Story', path: '/about' },
    { label: 'Team', path: '/about/team' },
    { label: 'FAQ', path: '/about/faqs' },
  ] },
  { label: 'Contact Us', path: '/contact', dropdown: true, items: [
    { label: 'Support', path: '/contact?section=support' },
    { label: 'Feedback', path: '/contact?section=feedback' },
  ] },
];

function isActivePath(path, currentPath) {
  if (!path || !currentPath) return false;
  try {
    const target = new URL(path, 'https://eventhub.invalid');
    const current = new URL(currentPath, 'https://eventhub.invalid');
    if (!target.search) {
      return target.pathname === current.pathname && !current.search;
    }
    for (const [key, value] of target.searchParams) {
      if (current.searchParams.get(key) !== value) return false;
    }
    return target.pathname === current.pathname;
  } catch {
    return false;
  }
}

export default function Navbar({
  currentPath = '/',
  onNavigate,
  theme: themeProp,
  onThemeToggle,
  user = null,
  onOpenLogin,
  onOpenRegister,
  mobileOpen: mobileOpenProp,
  onToggleMobile,
  onCloseMobile,
  navigation,
  actions,
  notifications,
}) {
  const [internalMobileOpen, setInternalMobileOpen] = useState(false);
  const navbarRef = useRef(null);
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('eventhub-theme') || themeProp || 'light';
    } catch {
      return themeProp || 'light';
    }
  });
  const [openAccordion, setOpenAccordion] = useState('');
  const [vendorCategories, setVendorCategories] = useState([]);
  const [vendorCategoriesLoading, setVendorCategoriesLoading] = useState(true);
  const [vendorCategoriesError, setVendorCategoriesError] = useState('');

  const mobileOpen = typeof mobileOpenProp === 'boolean' ? mobileOpenProp : internalMobileOpen;
  const setMobileOpen = (value) => {
    if (typeof onToggleMobile === 'function' && typeof mobileOpenProp === 'boolean') {
      onToggleMobile(value);
    } else {
      setInternalMobileOpen(value);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    apiClient.get('/platform/categories', { signal: controller.signal })
      .then((response) => {
        const payload = response?.data;
        const categories = Array.isArray(payload) ? payload
          : Array.isArray(payload?.categories) ? payload.categories
            : Array.isArray(payload?.data) ? payload.data
              : Array.isArray(payload?.data?.categories) ? payload.data.categories
              : null;
        if (!categories) throw new Error('Vendor categories could not be loaded because the response was invalid.');
        if (active) {
          setVendorCategories(cleanCategories(categories));
          setVendorCategoriesError('');
        }
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        setVendorCategoriesError(error?.message || 'Vendor categories could not be loaded.');
        console.error('Vendor categories could not be loaded:', error?.message);
      })
      .finally(() => {
        if (active) setVendorCategoriesLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('eventhub-theme', theme);
    } catch {
      // ignore
    }
    if (typeof onThemeToggle === 'function') onThemeToggle(theme);
  }, [theme, onThemeToggle]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setOpenAccordion('');
        if (mobileOpen) {
          setMobileOpen(false);
          if (typeof onCloseMobile === 'function') onCloseMobile();
        }
      }
    }

    function handlePointerDown(event) {
      if (navbarRef.current && !navbarRef.current.contains(event.target) && mobileOpen) {
        setMobileOpen(false);
        if (typeof onCloseMobile === 'function') onCloseMobile();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [mobileOpen, onCloseMobile]);

  function navigate(path) {
    if (typeof onNavigate === 'function') onNavigate(path);
    else window.location.assign(path);
    if (mobileOpen) {
      setMobileOpen(false);
      if (typeof onCloseMobile === 'function') onCloseMobile();
    }
  }

  function toggleTheme() {
    setTheme((current) => (current === 'light' ? 'dark' : 'light'));
  }

  function toggleMobile() {
    setMobileOpen(!mobileOpen);
  }

  function closeMobile() {
    setMobileOpen(false);
    if (typeof onCloseMobile === 'function') onCloseMobile();
  }

  const isHomeActive = isActivePath('/', currentPath);

  return (
    <nav className="eventhub-navbar" aria-label="Main navigation" ref={navbarRef}>
      <div className="eventhub-navbar-inner">
        <a
          className="eventhub-brand"
          href="/"
          onClick={(event) => {
            event.preventDefault();
            navigate('/');
          }}
          aria-label="EventHub home"
        >
          <span className="eventhub-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 48 48" width="40" height="40" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="shieldGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--primary)" />
                  <stop offset="100%" stopColor="var(--nav-text)" />
                </linearGradient>
              </defs>
              <path d="M24 4 L40 10 L40 24 C40 34 32 42 24 44 C16 42 8 34 8 24 L8 10 Z" fill="url(#shieldGrad)" stroke="var(--accent)" strokeWidth="2" />
              <text x="24" y="28" textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--accent)" fontFamily="Poppins, Inter, sans-serif">EH</text>
              <path d="M6 12 Q4 6 10 8 Q8 2 14 6" stroke="var(--accent)" strokeWidth="1.5" fill="none" />
              <path d="M42 12 Q44 6 38 8 Q40 2 34 6" stroke="var(--accent)" strokeWidth="1.5" fill="none" />
            </svg>
          </span>
          <span className="eventhub-brand-name">
            <span className="eventhub-brand-event">Event</span>
            <strong className="eventhub-brand-hub">Hub</strong>
          </span>
        </a>

        {navigation ? (
          <div className="eventhub-navigation-slot">{navigation}</div>
        ) : (
          <div className="eventhub-desktop-menu">
            <ul className="eventhub-navbar-menu">
              <li>
                <a
                  href="/"
                  className={`eventhub-nav-link ${isHomeActive ? 'active' : ''}`}
                  aria-current={isHomeActive ? 'page' : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    navigate('/');
                  }}
                >
                  Home
                </a>
              </li>
              {MENU_ITEMS.filter((item) => item.label !== 'Home').map((item) => (
                <li key={item.label} className="eventhub-nav-item">
                  {item.dropdown ? (
                    <NavDropdownComponent
                      label={item.label}
                      path={item.path}
                      items={item.label === 'Find Vendors' ? vendorCategories : item.items}
                      currentPath={currentPath}
                      onNavigate={navigate}
                      loading={vendorCategoriesLoading}
                      error={vendorCategoriesError}
                    />
                  ) : (
                    <a
                      href={item.path}
                      className={`eventhub-nav-link ${isActivePath(item.path, currentPath) ? 'active' : ''}`}
                      onClick={(event) => {
                        event.preventDefault();
                        navigate(item.path);
                      }}
                    >
                      {item.label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="eventhub-navbar-actions">
          <button
            type="button"
            className="eventhub-theme-toggle"
            aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
            aria-pressed={theme === 'dark'}
            onClick={toggleTheme}
          >
            {theme === 'light' ? <Moon size={20} aria-hidden="true" /> : <Sun size={20} aria-hidden="true" />}
          </button>
          {notifications}
          <div className="eventhub-desktop-actions">
            {actions || (
              <>
                <button type="button" className="eventhub-login-button" onClick={() => (onOpenLogin ? onOpenLogin() : navigate('/login'))}>
                  <User size={16} aria-hidden="true" /> Login
                </button>
                <button type="button" className="eventhub-register-button" onClick={() => (onOpenRegister ? onOpenRegister() : navigate('/register'))}>
                  <UserPlus size={16} aria-hidden="true" /> Register
                </button>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          className="eventhub-hamburger"
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileOpen}
          aria-controls="eventhub-mobile-menu"
          onClick={toggleMobile}
        >
          {mobileOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="eventhub-mobile-menu" id="eventhub-mobile-menu">
          <ul className="eventhub-mobile-navbar-menu">
            <li>
              <a
                href="/"
                className={`eventhub-nav-link ${isHomeActive ? 'active' : ''}`}
                onClick={(event) => {
                  event.preventDefault();
                  navigate('/');
                }}
              >
                Home
              </a>
            </li>
            {MENU_ITEMS.filter((item) => item.label !== 'Home').map((item) => (
              <li key={item.label} className="eventhub-mobile-nav-item">
                {item.dropdown ? (
                  <>
                    <button
                      type="button"
                      className="eventhub-mobile-dropdown-trigger"
                      aria-expanded={openAccordion === item.label}
                      onClick={() => setOpenAccordion((current) => (current === item.label ? '' : item.label))}
                    >
                      <span>{item.label}</span>
                      <ChevronDown size={14} aria-hidden="true" className={openAccordion === item.label ? 'rotated' : ''} />
                    </button>
                    {openAccordion === item.label && (item.label === 'Find Vendors' ? (
                      <VendorCategoryMenu
                        categories={vendorCategories}
                        loading={vendorCategoriesLoading}
                        error={vendorCategoriesError}
                        currentPath={currentPath}
                        onNavigate={navigate}
                        mobile
                      />
                    ) : (
                      <ul className="eventhub-mobile-dropdown-items">
                        {item.items.map((sub) => (
                          <li key={sub.path || sub.label}>
                            <a
                              href={sub.path}
                              onClick={(event) => {
                                event.preventDefault();
                                navigate(sub.path);
                              }}
                            >
                              {sub.label}
                            </a>
                          </li>
                        ))}
                      </ul>
                    ))}
                  </>
                ) : (
                  <a
                    href={item.path}
                    onClick={(event) => {
                      event.preventDefault();
                      navigate(item.path);
                    }}
                  >
                    {item.label}
                  </a>
                )}
              </li>
            ))}
          </ul>
          <div className="eventhub-mobile-actions">
            {actions || (
              <>
                <button type="button" className="eventhub-login-button" onClick={() => navigate('/login')}>
                  <User size={16} aria-hidden="true" /> Login
                </button>
                <button type="button" className="eventhub-register-button" onClick={() => navigate('/register')}>
                  <UserPlus size={16} aria-hidden="true" /> Register
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </nav>
  );
}

