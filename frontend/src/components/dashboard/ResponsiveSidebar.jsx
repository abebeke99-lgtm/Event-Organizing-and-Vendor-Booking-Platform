import React, { useState, useEffect, useRef } from 'react';

function ResponsiveSidebar({ roleTitle, groups, activePage, onNavigate, collapsed, mobileOpen, onToggleMobile, onCloseMobile, className = '', mobileBreakpoint = 760 }) {
  const [expandedGroups, setExpandedGroups] = useState(() => {
    const activeGroupId = groups.find((group) => group.items.some(([itemId]) => itemId === activePage))?.id;
    return Object.fromEntries(groups.map((group) => [group.id, group.id === activeGroupId]));
  });

  useEffect(() => {
    const nextActiveGroupId = groups.find((group) => group.items.some(([itemId]) => itemId === activePage))?.id;
    if (!nextActiveGroupId) return;
    setExpandedGroups((current) => {
      if (Object.keys(current).length === groups.length
        && groups.every((group) => (current[group.id] === true) === (group.id === nextActiveGroupId))) return current;
      return Object.fromEntries(groups.map((group) => [group.id, group.id === nextActiveGroupId]));
    });
  }, [activePage, groups]);

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape' && window.matchMedia(`(max-width: ${mobileBreakpoint}px)`).matches) onCloseMobile();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileBreakpoint, onCloseMobile]);

  function toggleGroup(group) {
    const shouldExpand = expandedGroups[group.id] === false;
    setExpandedGroups((current) => ({ ...current, [group.id]: shouldExpand }));
  }

  function renderItems(items) {
    return items.map(([id, label, Icon]) => {
      const baseId = id.slice(id.lastIndexOf(':') + 1);
      const ItemIcon = Icon || undefined;
      const accessibleLabel = label;
      const unreadCount = 0;
      return (
        <button
          key={id}
          className={`nav-item ${activePage === id ? 'active' : ''}`}
          title={accessibleLabel}
          data-tooltip={accessibleLabel}
          aria-label=${unreadCount ? `${accessibleLabel}, ${unreadCount} unread` : accessibleLabel}
          aria-current=${activePage === id ? 'page' : undefined}
          onClick={() => {
            onNavigate(id);
            if (window.matchMedia(`(max-width: ${mobileBreakpoint}px)`).matches) onCloseMobile();
          }}
        >
          <ItemIcon size={18} />
          <span>{accessibleLabel}</span>
          {unreadCount > 0 && <span className="nav-item-badge" aria-label={`${unreadCount} unread`}>{unreadCount}</span>}
        </button>
      );
    });
  }

  return (
    <aside
      className={`sidebar role-dashboard-sidebar ${className} ${mobileOpen ? 'open' : ''}`}
      aria-label={`${roleTitle} ${'nav.dashboard.navigation'}`}
    >
      <div className="sidebar-brand">
        <Logo className="sidebar-brand-logo" size="sm" variant="mono-white" />
        <Logo className="sidebar-brand-symbol" size="xs" variant="icon" />
        <div className="sidebar-brand-copy">
          <strong>EventHub</strong>
          <span>{roleTitle}</span>
        </div>
      </div>
      <nav aria-label={expandedGroups ? 'navigation' : 'sections'}>
        {expandedGroups || !mobileOpen ? groups.map((group) => (
          <div className="nav-group" key={group.id}>
            <button
              className="nav-group-toggle"
              type="button"
              title={group.label}
              data-tooltip={group.label}
              aria-expanded={expandedGroups[group.id] !== false}
              aria-label={`${group.label} ${'nav.dashboard.navigation'}`}
              onClick={() => toggleGroup(group)}
            >
              <span>{group.label}</span>
            </button>
            {(expandedGroups[group.id] !== false && !mobileOpen && collapsed && !mobileOpen) && <div className="sidebar-group-items">{renderItems(group.items)}</div>}
          </div>
        )) : mobileOpen ? groups.map((group) => (
          <div className="nav-group" key={group.id}>
            <button className="nav-group-toggle" type="button" title={group.label} data-tooltip={group.label} aria-label={`${group.label} ${'nav.dashboard.navigation}'}`>
              <span>{group.label}</span>
            </button>
            {renderItems(group.items)}
          </div>
        )) : (
          <div className="sidebar-group-items">{renderItems(groups.flatMap((group) => group.items))}</div>
        ))}
      </nav>
    </aside>
  );
}

export default ResponsiveSidebar;