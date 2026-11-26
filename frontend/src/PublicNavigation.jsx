import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown, ChevronRight, Mail, Phone, X,
} from 'lucide-react';
import { translate, translateNavigationLabel, useLanguage } from './language.js';
import { buildPublicNavigationMenu, isMenuItemActive, navigateAndCloseMenu, routeIsActive, updateOpenMenuPath } from './publicNavigationUtils.js';
import { recordRecentlyViewed } from './navigationFeatureUtils.js';
import { getTopBarSocialLinks } from './socialLinks.js';
import SocialMediaLink from './SocialMediaLink.js';

function clearPointerNavigationFocus() {
  const activeElement = document.activeElement;
  if (activeElement?.closest('.public-nav-list')) activeElement.blur();
}

function focusFirstMenuItem(trigger) {
  const menuId = trigger.getAttribute('aria-controls');
  window.setTimeout(() => document.getElementById(menuId)?.querySelector('[role="menuitem"]')?.focus(), 0);
}

function MenuItems({ items, level, routePath, onNavigate, close, openPath, setOpenPath, registerMenu, closeTimer }) {
  const language = useLanguage();
  const renderMenuChild = (child) => {
    const ChildIcon = child.icon && (typeof child.icon === 'function' || typeof child.icon === 'object')
      ? child.icon
      : null;
    const active = isMenuItemActive(child.path, routePath);
    if (child.children?.length || child.expandable) {
      return <MenuItems key={child.key || child.path} items={[child]} level={level + 1} routePath={routePath}
        onNavigate={onNavigate} close={close} openPath={openPath} setOpenPath={setOpenPath}
        registerMenu={registerMenu} closeTimer={closeTimer} />;
    }
    return <li role="none" key={child.key || child.path}>
      <a role="menuitem" href={child.path} title={child.title || child.label}
        className={`${active ? 'active ' : ''}${child.primary ? 'public-nav-primary' : ''}`.trim()}
        aria-current={active ? 'page' : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (event.detail > 0) clearPointerNavigationFocus();
          navigateAndCloseMenu(child.path, close, onNavigate);
        }}>
        {ChildIcon ? <ChildIcon className="public-nav-category-icon" aria-hidden="true" /> :
          typeof child.icon === 'string' && <img className="public-nav-category-icon" src={child.icon} alt="" aria-hidden="true" loading="lazy" />}
        <span className="public-nav-label">{translateNavigationLabel(child, language)}</span>
        {Number.isFinite(child.count) && <span className="public-nav-category-count">{child.count.toLocaleString(language === 'am' ? 'am-ET' : 'en-US')}</span>}
      </a>
    </li>;
  };

  return items.map((item) => {
    const hasChildren = Boolean(item.children?.length || item.expandable);
    const itemKey = `${level}:${item.key || item.path}`;
    const isOpen = openPath.includes(itemKey);
    const active = routeIsActive(item.path || '', routePath) || Boolean(item.children?.some((child) => (
      (child.key !== 'event-categories' && routeIsActive(child.path, routePath))
      || child.children?.some((grandchild) => routeIsActive(grandchild.path, routePath))
    )));
    const ItemIcon = item.icon && (typeof item.icon === 'function' || typeof item.icon === 'object')
      ? item.icon
      : null;
    const isRemoteCategoryMenu = ['services', 'categories', 'event-categories'].includes(item.key);
    return <li className={`public-nav-item ${hasChildren ? 'has-children' : ''} ${isOpen ? 'is-open' : ''}`} key={itemKey}
      onMouseEnter={(event) => {
        window.clearTimeout(closeTimer.current);
        if (hasChildren && window.matchMedia('(min-width: 1100px)').matches) {
          if (level === 0) clearPointerNavigationFocus();
          const trigger = event.currentTarget.querySelector(':scope > .public-nav-top-link-group > button, :scope > button');
          setOpenPath(itemKey, trigger?.getBoundingClientRect() || event.currentTarget.getBoundingClientRect());
        }
      }}
      onMouseLeave={() => {
        if (window.matchMedia('(min-width: 1100px)').matches) {
          closeTimer.current = window.setTimeout(() => setOpenPath(level > 0 ? 'parent' : ''), 150);
        }
      }}>
      {hasChildren ? <>
        {item.labelLink ? <div className={`public-nav-top-link-group ${active ? 'active' : ''} ${isOpen ? 'is-open' : ''}`}>
          <a role={level > 0 ? 'menuitem' : undefined} title={translateNavigationLabel(item, language)} className="public-nav-top-item public-nav-top-link-label" href={item.path}
            aria-current={active ? 'page' : undefined}
            onClick={(event) => {
              event.preventDefault();
              if (event.detail > 0) clearPointerNavigationFocus();
              navigateAndCloseMenu(item.path, close, onNavigate);
            }}>{translateNavigationLabel(item, language)}</a>
          <button type="button" role={level > 0 ? 'menuitem' : undefined} title={translateNavigationLabel(item, language)} aria-label={`${translateNavigationLabel(item, language)} menu`}
            className="public-nav-menu-trigger public-nav-top-item public-nav-top-link-chevron"
            aria-haspopup="menu" aria-expanded={isOpen} aria-current={active ? 'page' : undefined}
            aria-controls={`public-menu-${itemKey.replace(/[^a-z0-9_-]/gi, '-')}`}
            onClick={(event) => {
              if (event.detail > 0) clearPointerNavigationFocus();
              const shouldOpen = !isOpen;
              setOpenPath(shouldOpen ? itemKey : level > 0 ? 'parent' : '', event.currentTarget.getBoundingClientRect());
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                const trigger = event.currentTarget;
                setOpenPath(itemKey, event.currentTarget.getBoundingClientRect());
                focusFirstMenuItem(trigger);
              }
            }}>
            <ChevronDown size={15} aria-hidden="true" />
          </button>
        </div> :         <button type="button" role={level > 0 ? 'menuitem' : undefined} title={translateNavigationLabel(item, language)} className={`public-nav-menu-trigger public-nav-top-item level-${level} ${active ? 'active' : ''}`}
          aria-haspopup="menu" aria-expanded={isOpen} aria-current={active ? 'page' : undefined} aria-controls={`public-menu-${itemKey.replace(/[^a-z0-9_-]/gi, '-')}`}
          onClick={(event) => {
            if (event.detail > 0 && level === 0) clearPointerNavigationFocus();
            const shouldOpen = !isOpen;
            setOpenPath(shouldOpen ? itemKey : level > 0 ? 'parent' : '', event.currentTarget.getBoundingClientRect());
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopPropagation();
              const trigger = event.currentTarget;
              setOpenPath(itemKey, event.currentTarget.getBoundingClientRect());
              focusFirstMenuItem(trigger);
            }
          }}>
          {ItemIcon && <ItemIcon className="public-nav-category-icon" aria-hidden="true" />}
          <span className="public-nav-label">{translateNavigationLabel(item, language)}</span>{level === 0 ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
        </button>}
        <ul id={`public-menu-${itemKey.replace(/[^a-z0-9_-]/gi, '-')}`} role="menu" ref={(node) => registerMenu(itemKey, node)}
          className={`public-nav-dropdown level-${level + 1} ${isOpen ? 'is-open' : ''} ${item.submenuSide === 'left' ? 'opens-left' : ''}`}
          onKeyDown={(event) => {
            if (event.target.closest('ul') !== event.currentTarget) return;
            const menuItems = Array.from(event.currentTarget.querySelectorAll('[role="menuitem"]'));
            const index = menuItems.indexOf(document.activeElement);
            if (event.key === 'Escape' || event.key === 'ArrowLeft') {
              event.preventDefault();
              setOpenPath(level > 0 ? 'parent' : '');
              event.currentTarget.parentElement?.querySelector('button')?.focus();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const next = event.key === 'ArrowDown' ? (index + 1) % menuItems.length : (index - 1 + menuItems.length) % menuItems.length;
              menuItems[next]?.focus();
            } else if (event.key === 'ArrowRight') {
              const trigger = document.activeElement?.closest('.public-nav-item')?.querySelector(':scope > button');
              if (trigger) {
                event.preventDefault();
                if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
                focusFirstMenuItem(trigger);
              }
            }
          }}>
          {isRemoteCategoryMenu ? <>
            {item.loading ? <>
              {item.children.filter((child) => !child.database).map(renderMenuChild)}
              <li role="none"><div className="public-nav-state" role="status">{translate('publicNavLoadingCategories', language)}</div></li>
            </> : item.error ? <>
              {item.children.filter((child) => !child.database).map(renderMenuChild)}
              <li role="none"><div className="public-nav-state public-nav-vendor-error" role="alert">
                <span>{item.error}</span><button type="button" onClick={item.retry}>{translate('publicNavRetry', language)}</button>
              </div></li>
            </> : item.children.length
              ? item.children.map(renderMenuChild)
              : <li role="none"><div className="public-nav-state">{translate(item.emptyMessage || 'publicNavNoCategories', language)}</div></li>}
          </> : item.children.map(renderMenuChild)}
        </ul>
      </> : <a title={translateNavigationLabel(item, language)} className={`nav-link public-nav-top-item ${active ? 'active' : ''}`} href={item.path}
        aria-current={active ? 'page' : undefined}
        onClick={(event) => {
          event.preventDefault();
          if (event.detail > 0) clearPointerNavigationFocus();
          navigateAndCloseMenu(item.path, close, onNavigate);
        }}><span className="public-nav-label">{translateNavigationLabel(item, language)}</span></a>}
    </li>;
  });
}

export default function PublicNavigation({
  currentPath,
  mobileOpen,
  onCloseMobile,
  onNavigate,
  contactInfo = {},
  contactSettingsLoading = false,
  contactSettingsError = false,
  onRetryContact,
  mobileActions,
}) {
  const language = useLanguage();
  const [historyError, setHistoryError] = useState('');
  const [openPath, setOpenPathState] = useState([]);
  const mobileOpenRef = useRef(mobileOpen);
  const rootRef = useRef(null);
  const menuRefs = useRef(new Map());
  const closeTimer = useRef(null);
  const routePath = currentPath;

  function setOpenPath(path, parentRect) {
    window.clearTimeout(closeTimer.current);
    if (path === 'parent') {
      setOpenPathState((current) => updateOpenMenuPath(current, path));
      return;
    }
    if (!path) {
      setOpenPathState([]);
      return;
    }
    setOpenPathState((current) => updateOpenMenuPath(current, path));
    if (parentRect) {
      requestAnimationFrame(() => {
        const menu = menuRefs.current.get(path) || document.getElementById(`public-menu-${path.replace(/[^a-z0-9_-]/gi, '-')}`);
        if (!menu) return;
        const bounds = menu.getBoundingClientRect();
        menu.classList.toggle('opens-left', bounds.right > window.innerWidth && bounds.left > bounds.width);
      });
    }
  }

  function close() {
    setOpenPathState([]);
    onCloseMobile();
    if (mobileOpen) requestAnimationFrame(() => document.querySelector('.mobile-nav-toggle')?.focus());
  }

  useEffect(() => {
    function onPointerDown(event) {
      if (!rootRef.current?.contains(event.target)) {
        if (event.target.closest?.('.mobile-nav-toggle')) return;
        setOpenPathState([]);
        if (mobileOpen) onCloseMobile();
      }
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        setOpenPathState([]);
        onCloseMobile();
        if (mobileOpen) {
          requestAnimationFrame(() => document.querySelector('.mobile-nav-toggle')?.focus());
        }
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(closeTimer.current);
    };
  }, [mobileOpen, onCloseMobile]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [mobileOpen]);

  useEffect(() => {
    mobileOpenRef.current = mobileOpen;
  }, [mobileOpen]);

  useEffect(() => {
    setOpenPathState([]);
    if (mobileOpenRef.current) {
      onCloseMobile();
      requestAnimationFrame(() => document.querySelector('.mobile-nav-toggle')?.focus());
    }
  }, [currentPath, onCloseMobile]);

  useEffect(() => {
    if (!mobileOpen) return;
    requestAnimationFrame(() => rootRef.current?.querySelector('.public-nav-top-item')?.focus());
  }, [mobileOpen]);

  useEffect(() => {
    const match = currentPath.match(/^\/(events|vendors)\/([1-9]\d*)(?:\?|$)/);
    if (!match) return;
    try {
      recordRecentlyViewed(match[1] === 'events' ? 'event' : 'vendor', match[2]);
      setHistoryError('');
    } catch (issue) {
      setHistoryError(issue.message || translate('navigationRecentlyViewedSaveFailed', language));
    }
  }, [currentPath, language]);

  const menu = useMemo(() => buildPublicNavigationMenu(), []);

  const phone = String(contactInfo.phone || '').trim();
  const email = String(contactInfo.email || '').trim();
  const phoneHref = /^[+\d().\-\s]+$/.test(phone) ? `tel:${phone.replace(/[^\d+]/g, '')}` : '';
  const emailHref = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : '';
  const socialLinks = getTopBarSocialLinks(undefined, contactInfo.socials);
  const hasContactInfo = Boolean(phone || email || contactInfo.address || contactInfo.hours || socialLinks.length);

  return <>
    {mobileOpen && <button type="button" className="public-nav-backdrop" aria-label={translate('closeMenu', language)} onClick={close} />}
    <nav ref={rootRef} id="public-primary-navigation" className={`site-nav ${mobileOpen ? 'open' : ''}`} aria-label={translate('mainNavigation', language)}
    onKeyDown={(event) => {
      if (!mobileOpen || event.key !== 'Tab') return;
      const focusable = Array.from(rootRef.current?.querySelectorAll('a[href], button:not(:disabled)') || [])
        .filter((element) => element.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpenPathState([]); }}>
    <div className="public-nav-drawer-header">
      <strong>{translate('mainNavigation', language)}</strong>
      <button type="button" className="public-nav-drawer-close" aria-label={translate('closeMenu', language)} onClick={close}><X size={20} aria-hidden="true" /></button>
    </div>
    {historyError && <p className="public-nav-history-error" role="status">{historyError}</p>}
    <ul className={`public-nav-list ${mobileOpen ? 'mobile-open' : ''}`}>
      {menu.map((item) =>
        <MenuItems key={item.key} items={[item]} level={0} routePath={routePath} onNavigate={onNavigate} close={close}
          openPath={openPath} setOpenPath={setOpenPath} registerMenu={(key, node) => {
            if (node) menuRefs.current.set(key, node); else menuRefs.current.delete(key);
          }} closeTimer={closeTimer} />
      )}
    </ul>
    <div className="public-nav-drawer-footer">
      {(phone || email) && <div className="public-nav-drawer-contact">
        {phone && (phoneHref
          ? <a href={phoneHref} aria-label={`${translate('topBarPhone', language)}: ${phone}`}><Phone size={16} aria-hidden="true" /><span>{phone}</span></a>
          : <span><Phone size={16} aria-hidden="true" />{phone}</span>)}
        {email && (emailHref
          ? <a href={emailHref} aria-label={`${translate('topBarEmail', language)}: ${email}`}><Mail size={16} aria-hidden="true" /><span>{email}</span></a>
          : <span><Mail size={16} aria-hidden="true" />{email}</span>)}
      </div>}
      {socialLinks.length > 0 && <ul className="public-nav-drawer-social" aria-label={translate('topBarSocialLinks', language)}>
        {socialLinks.map((social) => <li key={social.id}><SocialMediaLink
          platform={social.id}
          label={`${translate('eventHubOn', language)} ${translate(social.labelKey, language)}`}
          url={social.url}
        /></li>)}
      </ul>}
      {mobileActions && <div className="public-nav-drawer-actions">{mobileActions}</div>}
      {contactSettingsLoading && <p role="status">{translate('loadingContactInfo', language)}</p>}
      {contactSettingsError && <p role="status">{translate('contactInfoUnavailable', language)} <button type="button" onClick={onRetryContact}>{translate('retry', language)}</button></p>}
      {!contactSettingsLoading && !contactSettingsError && !hasContactInfo && <p role="status">{translate('contactInfoUnavailable', language)}</p>}
    </div>
  </nav></>;
}
