import React from 'react';
import DashboardLayout from '../../layout/DashboardLayout.jsx';
import adminMenuItems from './AdminMenuItems.jsx';

function AdminDashboardLayout({ initialSlug = 'overview', children, pageTitle, pageEyebrow }) {
  const [currentSlug, setCurrentSlug] = React.useState(initialSlug);

  const sidebarItems = adminMenuItems.reduce((acc, item) => {
    acc[item.id] = item.label;
    return acc;
  }, {});

  return (
    <DashboardLayout
      sidebarGroups={[{ id: 'main-menu', items: adminMenuItems }}}
      activeMenuItem={currentSlug}
      onMenuSelect={(id) => setCurrentSlug(id)}
      pageTitle={pageTitle || 'Dashboard Overview'}
      pageEyebrow={pageEyebrow || 'ADMIN CONSOLE'}
    >
      {children}
    </DashboardLayout>
  );
}

export default AdminDashboardLayout;