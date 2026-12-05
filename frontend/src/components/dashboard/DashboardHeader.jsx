import React from 'react';
import { useLanguage } from '../language.js';
import { useTheme, setTheme } from '../theme.js';
import Logo from '../common/Logo.jsx';
import BrandLogo from '../common/BrandLogo.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import LanguageSelector from './LanguageSelector.jsx';

function DashboardHeader({ user, onNavigate, onLogout, onToggleSidebar, roleTitle, currentPath, showGlobalSearch = false }) {
  const language = useLanguage();
  const authSessionState = useAuthSessionSnapshot();
  const [globalSearch, setGlobalSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationItems, setNotificationItems] = useState([]);
  const [notificationUnreadTotal, setNotificationUnreadTotal] = useState(null);
  const [notificationLoading, setNotificationLoading] = useState(false);
  const [notificationError, setNotificationError] = useState('');
  const [notificationActionError, setNotificationActionError] = useState('');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [socketStatus, setSocketStatus] = useState('disconnected');
  const [siteContactInfo, setSiteContactInfo] = useState(null);
  const [contactInfoLoading, setContactInfoLoading] = useState(true);
  const [contactInfoError, setContactInfoError] = useState(false);
  const [contactInfoRetry, setContactInfoRetry] = useState(0);
  const isAuthenticated = Boolean(user);
  const routePath = currentPath.split('?')[0];
  const accountMenuRef = useRef(null);
  const mobileAccountMenuRef = useRef(null);
  const headerToolsRef = useRef(null);
  const role = String(user?.role || 'customer').toLowerCase();
  const canViewAdminNotifications = role !== 'admin' || hasAdminPermission(user, 'notifications.view');
  const canManageAdminNotifications = role !== 'admin' || hasAdminPermission(user, 'notifications.manage');
  const notificationEndpoint = isAuthenticated && authSessionState.status === 'authenticated'
    && canViewAdminNotifications
    ? `/${role}/notifications?page=1&pageSize=8`
    : null;
  const notificationBasePath = notificationEndpoint?.split('?')[0];
  const unreadCount = notificationUnreadTotal ?? notificationItems.filter((item) => !(item.read || item.status === 'read')).length;
  const dashboardPath = `/${role}/dashboard`;
  const profilePath = role === 'admin' ? '/admin/profile' : `/${role}/dashboard?view=${role === 'provider' && user?.vendorProfile ? 'account' : 'profile'}`;
  const accountSettingsPath = role === 'admin' ? '/admin/account-settings' : profilePath;
  const displayName = user?.name || user?.full_name || user?.email || 'EventHub User';

  function renderAuthActions(menuRef) {
    if (!isAuthenticated) {
      return (<div className="public-auth-actions">
        <button type="button" className="public-login-button" onClick={onOpenLogin}>{translate('login', language)}</button>
        <button type="button" className="public-register-button" onClick={onOpenRegister}>{translate('register', language)}</button>
      </div>);
    }

    return (<details className="public-account" ref={menuRef}>
      <summary className="public-account-trigger" aria-label={`${displayName}, ${translate(`${role}Dashboard`, language)}. ${translate('accountControl', language)}`}>
        <span className="public-account-avatar" aria-hidden="true">{displayName.trim().charAt(0).toUpperCase()}</span>
        <span className="public-account-copy"><strong>{displayName}</strong><small>{translate(`${mainRole}Dashboard`, language)}</small></span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="public-account-menu">
        {role !== 'admin' && !DEMO_AUTH_ENABLED && <button type="button" onClick={() => { menuRef.current.open = false; onNavigate('/ai-chat'); }}>{translate('aiChatAssistant', language)}</button>}
        {role !== 'admin' && !DEMO_AUTH_ENABLED && <button type="button" onClick={() => { menuRef.current.open = false; onNavigate('/account/connections'); }}>{translate('oauthConnectedAccounts', language)}</button>}
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(dashboardPath); }}>{translate('goToDashboard', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(accountSettingsPath); }}>{translate('accountSettings', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onNavigate(profilePath); }}>{translate('profile', language)}</button>
        <button type="button" onClick={() => { menuRef.current.open = false; onLogout(); }}>{translate('signOut', language)}</button>
      </div>
    </details>);
  }

  useEffect(() => {
    const controller = new AbortController();
    setContactInfoLoading(true);
    setContactInfoError(false);
    api('/contact', { signal: controller.signal })
      .then((response) => {
        if (!response?.data?.contact || typeof response.data.contact !== 'object') {
          throw new Error('Public contact settings returned an invalid response.');
        }
        const contactInfo = buildContactInfo(response.data.contact);
        setSiteContactInfo(contactInfo);
        onContactInfoChange?.(contactInfo);
        setContactInfoError(false);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setContactInfoError(true);
        console.error('Public contact settings could not be loaded:', error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setContactInfoLoading(false);
      });
    return () => controller.abort();
  }, [contactInfoRetry, onContactInfoChange]);

  useEffect(() => {
    if (!notificationEndpoint) {
      setNotificationItems([]);
      setNotificationUnreadTotal(null);
      setNotificationLoading(false);
      setNotificationsOpen(false);
      return undefined;
    }

    const controller = new AbortController();
    setNotificationUnreadTotal(null);
    setNotificationLoading(true);
    setNotificationError('');
    const unreadCountRequest = role === 'admin' || role === 'provider' ? Promise.resolve(null) : api(`/customer/notifications/count`, { signal: controller.signal });
    Promise.all([
      api(notificationEndpoint, { signal: controller.signal }),
      unreadCountRequest,
    ])
      .then(([response, countResponse]) => {
        if (!Array.isArray(response?.data)) throw new Error('Notifications could not be loaded because the response was invalid.');
        setNotificationItems(response.data);
        const unreadTotal = role === 'admin' || role === 'provider' ? response.unreadCount : countResponse?.data?.unreadNotifications;
        if (!Number.isFinite(unreadTotal)) throw new Error('The unread notification count could not be loaded.');
        setNotificationUnreadTotal(Math.max(0, unreadTotal));
      })
      .catch((error) => {
        if (error.name === 'AbortError') return;
        setNotificationError(error.message || 'Notifications could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setNotificationLoading(false);
      });

    return () => controller.abort();
  }, [notificationEndpoint, notificationRetry, role]);

  useEffect(() => {
    if (!notificationEndpoint || authSessionState.status !== 'authenticated') {
      setSocketStatus('disconnected');
      return undefined;
    }
    let origin;
    try {
      origin = new URL(apiClient.defaults.baseURL || window.location.origin, window.location.origin).origin;
    } catch {
      setSocketStatus('unavailable');
      return undefined;
    }
    const socket = io(origin, {
      withCredentials: true,
      reconnection: true,
      reconnectionDelayMax: 5000,
    });
    setSocketStatus('connecting');
    socket.on('connect', () => setSocketStatus('connected'));
    socket.on('disconnect', () => setSocketStatus('connecting'));
    socket.on('connect_error', () => setSocketStatus('unavailable'));
    socket.on('notification:new', () => {
      setNotificationRetry((retry) => retry + 1);
    });
    return () => {
      socket.disconnect();
      setSocketStatus('disconnected');
    };
  }, [authSessionState.status, notificationEndpoint, role, user?.id]);

  async function markNotificationRead(notification) {
    if (!notificationBasePath || notificationBusy || !canManageAdminNotifications) return;
    setNotificationBusy(true);
    setNotificationActionError('');
    try {
      await api(`${notificationBasePath}/${notification.id}/read`, { method: 'POST' });
      setNotificationItems((items) => items.map((item) => item.id === notification.id ? { ...item, read: true, status: 'read' } : item));
      if (isUnreadNotification(notification)) {
        setNotificationUnreadTotal((count) => count === null ? null : Math.max(0, count - 1));
      }
    } catch (error) {
      setNotificationActionError(error.message || translate('notificationUpdateFailed', language));
    } finally {
      setNotificationBusy(false);
    }
  }

  async function markAllNotificationsRead() {
    if (!notificationBasePath || notificationBusy || !canManageAdminNotifications) return;
    setNotificationBusy(true);
    setNotificationActionError('');
    try {
      await api(`${notificationBasePath}/read-all`, { method: 'POST' });
      setNotificationItems((items) => items.map((item) => ({ ...item, read: true, status: 'read' })));
      setNotificationUnreadTotal(0);
    } catch (error) {
      setNotificationActionError(error.message || translate('notificationUpdateFailed', language));
    } finally {
      setNotificationBusy(false);
    }
  }

  function viewAllNotifications() {
    setNotificationsOpen(false);
    onNavigate(role === 'admin' ? '/admin/notifications' : `${dashboardPath}?view=notifications`);
  }

  useEffect(() => {
    function handlePointerDown(event) {
      if (!headerToolsRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setNotificationsOpen(false);
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  function isUnreadNotification(item) {
    return !(item.read || item.status === 'read');
  }

  return (
    <header className="dashboard-header">
      <div className="dashboard-header-start">
        <button className="icon-button dashboard-sidebar-toggle" type="button" onClick={onToggleSidebar} aria-label="Collapse sidebar" aria-expanded="true" title="Collapse sidebar">
          <PanelLeftOpen size={19} />
        </button>
      </div>
      {showGlobalSearch && (
        <form className="dashboard-global-search" role="search" onSubmit={(event) => {
          event.preventDefault();
          if (globalSearch.trim()) onNavigate('users');
        }}>
          <Search size={16} aria-hidden="true"/>
          <input type="search" maxLength="120" value={globalSearch} onChange={(event) => setGlobalSearch(event.target.value)} aria-label="Search dashboard" placeholder="Search users, providers, or events"/>
          <button type="submit" aria-label="Submit search"><ArrowRight size={16}/></button>
        </form>
      )}
      <div className="dashboard-header-actions">
        {role !== 'admin' && <LanguageSelector user={user} showIcon={false} />}
        <ThemeToggle />
        {notificationEndpoint && <div className="public-notification-anchor">
          <button type="button" className="public-header-icon-button public-notification-toggle" aria-label={`${translate('notifications', language)}${unreadCount ? `, ${unreadCount} ${translate('unread', language)}` : ''}`} title={translate('notifications', language)} aria-expanded={notificationsOpen} aria-controls="header-notifications-panel" onClick={() => setNotificationsOpen((open) => !open)}>
            <Bell size={19} aria-hidden="true"/>{unreadCount > 0 && <span className="notification-count" aria-label={`${unreadCount} ${translate('unread', language)}`}>{formatNotificationBadgeCount(unreadCount)}</span>}
          </button>
          {notificationsOpen && <section id="header-notifications-panel" className="public-notification-panel" aria-label={translate('notifications', language)} aria-live="polite">
            <div className="public-notification-heading">
              <div><strong>{translate('notifications', language)}</strong><span>{unreadCount ? `${unreadCount} ${translate('unread', language)}` : translate('allCaughtUp', language)}</span><small className={`notification-connection-status is-${socketStatus.charAt(0).toUpperCase()}${socketStatus.slice(1)}`}>{translate(`socketStatus${socketStatus.charAt(0).toUpperCase()}${socketStatus.slice(1)}`, language)}</small></div>
              {unreadCount > 0 && canManageAdminNotifications && <button type="button" onClick={markAllNotificationsRead} disabled={notificationBusy}>{translate('markAllAsRead', language)}</button>}
            </div>
            {notificationLoading ? <div className="public-notification-empty" role="status">{translate('notificationsLoading', language)}</div>
              : notificationError ? <div className="public-notification-error"><span>{notificationError}</span><button type="button" onClick={() => setNotificationRetry((retry) => retry + 1)}>{translate('retry', language)}</button></div>
                : notificationItems.length ? <ul>{notificationItems.slice(0, 8).map((item) => <li key={item.id} className={isUnreadNotification(item) ? 'unread' : ''}>
                  <strong>{item.title}</strong><p>{item.message}</p>
                  {(item.createdAt || item.created_at) && <time dateTime={item.createdAt || item.created_at}>{new Date(item.createdAt || item.created_at).toLocaleString()}</time>}
                  {isUnreadNotification(item) && canManageAdminNotifications && <button type="button" onClick={() => markNotificationRead(item)} disabled={notificationBusy}>{translate('markAsRead', language)}</button>}
                </li>)}</ul> : <div className="public-notification-empty">{translate('allCaughtUp', language)}</div>}
            {notificationActionError && <div className="public-notification-error" role="alert">{translate('notificationUpdateFailed', language)} {notificationActionError}</div>}
            <div className="public-notification-footer"><button type="button" onClick={viewAllNotifications}>{translate('viewAllNotifications', language)}</button></div>
          </section>}
        </div>}
      </div>
      <div className="public-header-auth-desktop">{renderAuthActions(accountMenuRef)}</div>
      <button
        type="button"
        className="mobile-nav-toggle"
        aria-label={mobileMenuOpen ? 'closeMenu' : 'openMenu'}
        aria-expanded={mobileMenuOpen}
        aria-controls="public-primary-navigation"
        onClick={() => setMobileMenuOpen((open) => !open)}
      >
        {mobileMenuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
      </button>
    </header>
  );
}

export default DashboardHeader;