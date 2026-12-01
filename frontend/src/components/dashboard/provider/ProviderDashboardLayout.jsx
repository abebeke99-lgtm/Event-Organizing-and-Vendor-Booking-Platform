import React from 'react';
import DashboardLayout from '../../layout/DashboardLayout.jsx';
import providerMenuItems from './ProviderMenuItems.jsx';

function ProviderDashboardLayout({ initialView = 'provider-overview', children, pageTitle, pageEyebrow }) {
  const [currentView, setCurrentView] = React.useState(initialView);

  const sidebarItems = providerMenuItems.reduce((acc, item) => {
    acc[item.id] = item.label;
    return acc;
  }, {});

  return (
    <DashboardLayout
      sidebarGroups={[{ id: 'main-menu', items: providerMenuItems }}}
      activeMenuItem={currentView}
      onMenuSelect={(id) => setCurrentView(id)}
      pageTitle={pageTitle || 'Dashboard Overview'}
      pageEyebrow={pageEyebrow || 'PROVIDER WORKSPACE'}
    >
      {children}
    </DashboardLayout>
  );
}

export default ProviderDashboardLayout;