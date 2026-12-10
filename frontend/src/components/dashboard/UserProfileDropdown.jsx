import React from 'react';
import { User, LogOut, Settings } from 'lucide-react';

function UserProfileDropdown({ user, onNavigate, onLogout, role }) {
  const displayName = user.name || user.full_name || user.email || 'EventHub User';
  const mainRole = role || 'customer';

  return (
    <details className="relative inline-block">
      <summary
        aria-label={`Profile, ${displayName}`}
        className="flex items-center rounded-full"
      >
        <img
          className="h-8 w-8 rounded-full object-cover"
          src={user.profilePhotoUrl || '/placeholder-user.svg'}
          alt={`${displayName}'s profile`}
        />
        <span className="ml-2 text-sm font-medium text-eventhub-text">
          {displayName}
        </span>
      </summary>
      <div
        role="dialog"
        aria-label={`User profile for ${displayName}`}
        className="absolute right-0 mt-2 w-48 rounded-md bg-white border border-eventhub-border shadow-lg py-2 z-50"
      >
        <div className="px-2 py-1 text-sm text-eventhub-muted border-b border-eventhub-border">
          <strong>{displayName}</strong>
        </div>
        <div className="px-2 py-1">
          <button
            className="w-full justify-start text-left px-2 py-1.5 text-sm hover:bg-eventhub-surface transition-colors"
            onClick={() => onNavigate(mainRole === 'admin' ? '/admin/profile' : `/${mainRole}/dashboard?view=profile`)}
          >
            Edit profile
            <User size={14} className="align-middle ml-1"/>
          </button>
          <button
            className="w-full justify-start text-left px-2 py-1.5 text-sm hover:bg-eventhub-surface transition-colors"
            onClick={() => onNavigate(mainRole === 'admin' ? '/admin/account-settings' : `/${mainRole}/dashboard?view=account-settings`)}
          >
            Account settings
            <Settings size={14} className="align-middle ml-1"/>
          </button>
          <button
            className="w-full justify-start text-left px-2 py-1.5 text-sm hover:bg-[color-mix(in_srgb,var(--theme-danger)_10%,transparent)] text-[var(--theme-danger-text)] transition-colors"
            onClick={onLogout}
          >
            Sign out
            <LogOut size={14} className="align-middle ml-1"/>
          </button>
        </div>
      </div>
    </details>
  );
}

export default UserProfileDropdown;