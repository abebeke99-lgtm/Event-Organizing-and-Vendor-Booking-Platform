import React from 'react';
import { useLanguage } from '../language.js';
import { useAuthSessionSnapshot } from '../App.jsx';
import Sidebar from '../App.jsx';

function DashboardSidebar({
  roleTitle,
  groups,
  activePage,
  onNavigate,
  language,
  user,
  collapsed = false,
  mobileOpen = false,
  onCloseMobile = () => {},
  onLogout,
}) {
  const authSessionState = useAuthSessionSnapshot();

  function navigate(id) {
    onNavigate(id);
  }

  return <Sidebar
    roleTitle={roleTitle}
    groups={groups}
    activePage={activePage}
    onNavigate={navigate}
    collapsed={collapsed}
    mobileOpen={mobileOpen}
    onCloseMobile={onCloseMobile}
    language={language}
    customerUser={user.role === 'customer' ? user : undefined}
    adminUser={user.role === 'admin' ? user : undefined}
    providerUser={user.role === 'provider' ? user : undefined}
    onLogout={onLogout}
    flat={user.role === 'customer'}
  />;
}

export default DashboardSidebar;