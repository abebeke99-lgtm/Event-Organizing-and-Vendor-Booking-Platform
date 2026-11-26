import React, { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Tags } from 'lucide-react';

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

function getCategoryCount(category) {
  return Number(category.count ?? category.vendorCount ?? category.vendor_count ?? 0);
}

export function VendorCategoryMenu({ categories, loading, error, currentPath, onNavigate, open = true, mobile = false }) {
  const [startIndex, setStartIndex] = useState(0);
  const canScroll = categories.length > 5;
  const lastStartIndex = Math.max(0, categories.length - 5);
  const visibleCategories = categories.slice(startIndex, startIndex + 5);

  useEffect(() => {
    if (open) setStartIndex(0);
  }, [open]);

  function scrollByOne(direction) {
    setStartIndex((current) => Math.min(lastStartIndex, Math.max(0, current + direction)));
  }

  function handleKeyDown(event) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      scrollByOne(1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      scrollByOne(-1);
    }
  }

  function handleWheel(event) {
    if (!canScroll || event.deltaY === 0) return;
    event.preventDefault();
    scrollByOne(event.deltaY > 0 ? 1 : -1);
  }

  return (
    <div
      className={`eventhub-vendor-menu${mobile ? ' mobile' : ''}`}
      role={mobile ? 'menu' : undefined}
      onKeyDown={handleKeyDown}
      onWheel={handleWheel}
    >
      {canScroll && (
        <button
          type="button"
          className="eventhub-vendor-scroll-button"
          aria-label="Scroll up"
          disabled={startIndex === 0}
          onClick={() => scrollByOne(-1)}
        >
          <ChevronUp size={16} aria-hidden="true" />
        </button>
      )}
      {loading ? (
        <div className="eventhub-vendor-state" role="status">Loading...</div>
      ) : error ? (
        <div className="eventhub-vendor-state" role="alert">{error}</div>
      ) : categories.length === 0 ? (
        <div className="eventhub-vendor-state">No categories available</div>
      ) : (
        <ul className="eventhub-vendor-list">
          {visibleCategories.map((category) => {
            const slug = category.slug || category.name;
            const categoryPath = `/vendors?category=${encodeURIComponent(slug)}`;
            return (
              <li key={category.id ?? `${category.name}-${slug}`} role="none">
                <button
                  type="button"
                  role="menuitem"
                  className={`eventhub-vendor-category${isActivePath(categoryPath, currentPath) ? ' active' : ''}`}
                  onClick={() => onNavigate(categoryPath)}
                >
                  <span className="eventhub-vendor-category-name">
                    <Tags size={16} aria-hidden="true" />
                    <span title={category.name}>{category.name}</span>
                  </span>
                  <span className="eventhub-vendor-count">{getCategoryCount(category)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {canScroll && (
        <button
          type="button"
          className="eventhub-vendor-scroll-button"
          aria-label="Scroll down"
          disabled={startIndex >= lastStartIndex}
          onClick={() => scrollByOne(1)}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        className="eventhub-vendor-footer"
        onClick={() => onNavigate('/vendors')}
      >
        View all categories
      </button>
    </div>
  );
}

export default function NavDropdown({ label, path, items = [], currentPath, onNavigate, mobile = false, loading = false, error = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const menuId = useId();
  const isVendorMenu = label === 'Find Vendors';

  useEffect(() => {
    function onClickOutside(event) {
      if (ref.current && !ref.current.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape' && open) {
        setOpen(false);
        ref.current?.querySelector('.eventhub-dropdown-trigger')?.focus();
      }
    }
    document.addEventListener('mousedown', onClickOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const active = items.some((item) => isActivePath(item.path, currentPath)) || isActivePath(path, currentPath);

  function handleToggle() {
    setOpen((value) => !value);
  }

  function handleNavigate(itemPath) {
    if (typeof onNavigate === 'function') onNavigate(itemPath);
    setOpen(false);
  }

  return (
    <div
      className={`eventhub-nav-dropdown ${open ? 'open' : ''}`}
      ref={ref}
      onMouseLeave={() => {
        if (!mobile && isVendorMenu) setOpen(false);
      }}
    >
      <button
        type="button"
        className={`eventhub-nav-link eventhub-dropdown-trigger ${active ? 'active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={handleToggle}
        onMouseEnter={() => {
          if (!mobile) setOpen(true);
        }}
        onMouseLeave={() => {
          if (!mobile && !isVendorMenu) setOpen(false);
        }}
      >
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden="true" className="eventhub-chevron" />
      </button>
      <div
        className={`eventhub-dropdown-menu${isVendorMenu ? ' eventhub-vendor-dropdown-menu' : ''}`}
        id={menuId}
        role="menu"
        onMouseEnter={() => {
          if (!mobile) setOpen(true);
        }}
        onMouseLeave={() => {
          if (!mobile && !isVendorMenu) setOpen(false);
        }}
      >
        {isVendorMenu ? (
          <VendorCategoryMenu
            categories={items}
            loading={loading}
            error={error}
            currentPath={currentPath}
            onNavigate={handleNavigate}
            open={open}
          />
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.path || item.label} role="none">
                <button
                  type="button"
                  role="menuitem"
                  className={isActivePath(item.path, currentPath) ? 'active' : ''}
                  onClick={() => handleNavigate(item.path)}
                >
                  <span>{item.label}</span>
                  {item.children && <ChevronRight size={12} aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
