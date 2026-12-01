import React from 'react';
import DashboardLayout from '../../layout/DashboardLayout.jsx';
import customerMenuItems from './CustomerMenuItems.jsx';

function CustomerDashboardLayout({ initialView = 'overview', children, pageTitle, pageEyebrow }) {
  const [currentView, setCurrentView] = React.useState(initialView);

  const sidebarItems = customerMenuItems.reduce((acc, item) => {
    acc[item.id] = item.label;
    return acc;
  }, {});

  return (
    <DashboardLayout
      sidebarGroups={[{ id: 'main-menu', items: customerMenuItems }}}
      activeMenuItem={currentView}
      onMenuSelect={(id) => setCurrentView(id)}
      pageTitle={pageTitle || 'Dashboard'}
      pageEyebrow={pageEyebrow || 'EVENTHUB'}
    >
      {children}
    </DashboardLayout>
  );
}

export default CustomerDashboardLayout;