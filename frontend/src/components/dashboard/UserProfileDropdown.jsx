import React, { useEffect, useState } from 'react';
import { ChevronDown, LogOut, Settings, UserRound } from 'lucide-react';

function Avatar({ avatarUrl, displayName, className }) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => setImageFailed(false), [avatarUrl]);

  if (avatarUrl && !imageFailed) {
    return (
      <span className={className} aria-hidden="true">
        <img
          src={avatarUrl}
          alt=""
          onError={() => setImageFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className={className} aria-hidden="true">
      {String(displayName).trim().charAt(0).toUpperCase()}
    </span>
  );
}

function ProfileIdentityHeader({ avatarUrl, displayName, roleLabel }) {
  return (
    <div className="dashboard-profile-menu-header" role="group" aria-label="Signed-in user">
      <Avatar avatarUrl={avatarUrl} displayName={displayName} className="dashboard-profile-menu-avatar" />
      <div>
        <strong>{displayName}</strong>
        <small>{roleLabel}</small>
      </div>
    </div>
  );
}

function UserProfileDropdown({
  user,
  avatar,
  name,
  role,
  roleLabel,
  accountRoleLabel,
  profileTarget,
  settingsTarget,
  onNavigate,
  onLogout,
  open,
  onToggle,
  onClose,
  triggerRef,
  menuRef,
  containerRef,
  variant = 'dashboard',
  profileLabel = 'Profile',
  settingsLabel = 'Settings',
  logoutLabel = 'Logout',
}) {
  const displayName = name || user?.name || user?.full_name || user?.email || 'EventHub User';
  const displayRole = roleLabel || accountRoleLabel || role || 'User';
  const avatarUrl = avatar || user?.profilePhotoUrl || '';
  const mainRole = String(role || user?.role || 'customer').toLowerCase();
  const profilePath = profileTarget || (mainRole === 'admin'
    ? '/admin/profile'
    : `/${mainRole}/dashboard?view=profile`);
  const settingsPath = settingsTarget || (mainRole === 'admin'
    ? '/admin/account-settings'
    : `/${mainRole}/dashboard?view=account-settings`);

  function closeAndNavigate(target) {
    onClose?.();
    onNavigate?.(target);
  }

  function closeAndLogout() {
    onClose?.();
    onLogout?.();
  }

  function closePublicMenu() {
    if (containerRef?.current) containerRef.current.open = false;
  }

  function navigatePublic(target) {
    closePublicMenu();
    onNavigate?.(target);
  }

  function logoutPublic() {
    closePublicMenu();
    onLogout?.();
  }

  if (variant === 'public') {
    return (
      <details className="public-account" ref={containerRef}>
        <summary
          className="public-account-trigger"
          aria-label={`${displayName}, ${displayRole}. Account menu`}
        >
          <Avatar avatarUrl={avatarUrl} displayName={displayName} className="public-account-avatar" />
          <span className="public-account-copy">
            <strong>{displayName}</strong>
            <small>{displayRole}</small>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="public-account-menu" role="menu" aria-label={`${displayName} account menu`}>
          <ProfileIdentityHeader
            avatarUrl={avatarUrl}
            displayName={displayName}
            roleLabel={displayRole}
          />
          <button type="button" role="menuitem" onClick={() => navigatePublic(profilePath)}>
            <UserRound size={18} aria-hidden="true" />
            <span>{profileLabel}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => navigatePublic(settingsPath)}>
            <Settings size={18} aria-hidden="true" />
            <span>{settingsLabel}</span>
          </button>
          <div className="dashboard-profile-menu-divider" role="separator" />
          <button type="button" role="menuitem" className="dashboard-profile-menu-logout" onClick={logoutPublic}>
            <LogOut size={18} aria-hidden="true" />
            <span>{logoutLabel}</span>
          </button>
        </div>
      </details>
    );
  }

  return (
    <div className="dashboard-popover-anchor dashboard-profile-anchor">
      <button
        ref={triggerRef}
        className="dashboard-photo-toggle dashboard-profile-trigger"
        type="button"
        aria-label={`Open account menu for ${displayName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="dashboard-account-menu"
        title={displayName}
        onClick={onToggle}
      >
        <Avatar avatarUrl={avatarUrl} displayName={displayName} className="dashboard-avatar" />
        <span className="dashboard-profile-copy">
          <strong>{displayName}</strong>
          <small>{displayRole}</small>
        </span>
        <ChevronDown className={`dashboard-profile-caret ${open ? 'is-open' : ''}`} size={15} aria-hidden="true" />
      </button>
      {open && (
        <section
          ref={menuRef}
          id="dashboard-account-menu"
          className="dashboard-popover dashboard-profile-popover"
          role="menu"
          aria-label={`${displayName} account menu`}
        >
          <ProfileIdentityHeader
            avatarUrl={avatarUrl}
            displayName={displayName}
            roleLabel={displayRole}
          />
          <button
            className="dashboard-profile-menu-item"
            type="button"
            role="menuitem"
            onClick={() => closeAndNavigate(profilePath)}
          >
            <UserRound size={20} aria-hidden="true" />
            <span>{profileLabel}</span>
          </button>
          <button
            className="dashboard-profile-menu-item"
            type="button"
            role="menuitem"
            onClick={() => closeAndNavigate(settingsPath)}
          >
            <Settings size={20} aria-hidden="true" />
            <span>{settingsLabel}</span>
          </button>
          <div className="dashboard-profile-menu-divider" role="separator" />
          <button
            className="dashboard-profile-menu-item dashboard-profile-menu-logout"
            type="button"
            role="menuitem"
            onClick={closeAndLogout}
          >
            <LogOut size={20} aria-hidden="true" />
            <span>{logoutLabel}</span>
          </button>
        </section>
      )}
    </div>
  );
}

export default UserProfileDropdown;
