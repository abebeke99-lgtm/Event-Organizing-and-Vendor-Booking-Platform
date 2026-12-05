import React from 'react';
import AdminDashboardLayout from './AdminDashboardLayout.jsx';
import AdminDashboardOverview from '../../AdminDashboardOverview.jsx';

const adminPages = {
  overview: AdminDashboardOverview,
};

function getAdminPage(slug) {
  return adminPages[slug] || AdminDashboardOverview;
}

function AdminDashboardPage({ initialSlug = 'overview' }) {
  const [currentSlug, setCurrentSlug] = React.useState(initialSlug);
  const PageComponent = getAdminPage(currentSlug);

  return (
    <AdminDashboardLayout
      pageTitle={currentSlug === 'overview' ? 'Dashboard Overview' : `${currentSlug.replace(/-/g, ' ').title}`}
    >
      <PageComponent />
    </AdminDashboardLayout>
  );
}

export default AdminDashboardPage;