import React from 'react';
import { useLanguage } from '../language.js';
import { useTheme, setTheme } from '../theme.js';
import { useAuthSessionSnapshot } from '../App.jsx';
import { translate, mainRoleForRole, dashboardPathForRole } from '../App.jsx';
import Logo from '../common/Logo.jsx';
import BrandLogo from '../common/BrandLogo.jsx';
import ThemeToggle from './ThemeToggle.jsx';
import LanguageSelector from './LanguageSelector.jsx';
import { formatNotificationBadgeCount } from '../App.jsx';
import DashboardHeader from './DashboardHeader.jsx';
import DashboardSidebar from './DashboardSidebar.jsx';
import DashboardBreadcrumbs from './DashboardBreadcrumbs.jsx';

function DashboardLayout({
  children,
  sidebarGroups,
  activeMenuItem,
  onMenuSelect,
  pageTitle,
  pageEyebrow = '',
  showBreadcrumbs = true,
  breadcrumbsItems = []
}) {
  const language = useLanguage();
  const authSessionState = useAuthSessionSnapshot();
  const t = (key) => translate(key, language);
  const role = authSessionState.user?.role || 'customer';
  const mainRole = mainRoleForRole(role);
  const isAuthenticated = authSessionState.status === 'authenticated';
  const user = authSessionState.user;

  const profilePath = role === 'admin'
    ? '/admin/profile'
    : `${dashboardPathForRole(role)}?view=${role === 'provider' && user?.vendorProfile ? 'account' : 'profile'}`;

  const accountSettingsPath = role === 'admin' ? '/admin/account-settings' : `${dashboardPathForRole(role)}?view=account-settings`;

  function handleNavigate(path) {
    onMenuSelect(path);
  }

  const shellClass = role === 'admin'
    ? 'dashboard-admin-shell dashboard-root'
    : 'dashboard-role-shell dashboard-root';

  return (
    <div className={shellClass}>
      {isAuthenticated && (
        <DashboardHeader
          user={user}
          onNavigate={handleNavigate}
          onLogout={() => {}}
          roleTitle={mainRole}
          currentPath="/dashboard"
          showGlobalSearch={role === 'customer'}
        />
      )}

      {isAuthenticated && (
        <DashboardSidebar
          roleTitle={mainRole}
          groups={sidebarGroups}
          activePage={activeMenuItem}
          onNavigate={handleNavigate}
          language={language}
          user={user}
        />
      )}

      <main className="dashboard-main">
        {showBreadcrumbs && breadcrumbsItems.length > 0 && (
          <DashboardBreadcrumbs items={breadcrumbsItems} />
        )}

        <div className="dashboard-content-wrapper">
          <section className="page-header">
            <div className="page-header-inner">
              {pageEyebrow && <p className="eyebrow">{pageEyebrow}</p>}
              <h1>{pageTitle}</h1>
            </div>
          </section>

          <section className="dashboard-content">
            {children}
          </section>
        </div>
      </main>
    </div>
  );
}

export default DashboardLayout;