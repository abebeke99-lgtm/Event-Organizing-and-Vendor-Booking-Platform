import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

function SidebarDropdown({ id, label, items, icon, onNavigate, activePage, disabled }) {
  const [expanded, setExpanded] = useState(
    activePage === id || activePage?.startsWith(`${id}-`)
  );

  function toggleExpand() {
    setExpanded(!expanded);
  }

  return (
    <div className="nav-group">
      <button
        className="nav-group-toggle w-full justify-start text-left px-2 py-1.5 text-sm hover:bg-eventhub-surface transition-colors flex items-center"
        type="button"
        title={label}
        data-tooltip={label}
        aria-expanded={expanded}
        aria-label={`${label} navigation`}
        onClick={toggleExpand}
        disabled={disabled}
      >
        <span>{label}</span>
        <ChevronDown size={16} className="ml-2 align-middle transition-transform {expanded ? 'rotate-180' : ''}"/>
      </button>
      {expanded && !disabled && (
        <div className="sidebar-group-items">
          {items.map(([itemId, itemLabel]) => (
            <button
              key={itemId}
              className={`nav-item ${activePage === itemId ? 'active' : ''}`}
              title={itemLabel}
              data-tooltip={itemLabel}
              aria-label={itemLabel}
              aria-current=${activePage === itemId ? 'page' : undefined}
              onClick={() => onNavigate(itemId)}
            >
              <span>{itemLabel}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default SidebarDropdown;