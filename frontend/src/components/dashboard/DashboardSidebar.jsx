import React from 'react';
import { useLanguage } from '../language.js';
import { useAuthSessionSnapshot } from '../App.jsx';
import Sidebar from '../App.jsx';

function DashboardSidebar({ roleTitle, groups, activePage, onNavigate, language, user }) {
  const authSessionState = useAuthSessionSnapshot();

  function navigate(id) {
    onNavigate(id);
  }

  return <Sidebar
    roleTitle={roleTitle}
    groups={groups}
    activePage={activePage}
    onNavigate={navigate}
    collapsed={false}
    mobileOpen={false}
    onCloseMobile={() => {}}
    customerUser={user.role === 'customer' ? user : undefined}
    adminUser={user.role === 'admin' ? user : undefined}
    providerUser={user.role === 'provider' ? user : undefined}
    flat={false}
  />;
}

export default DashboardSidebar;