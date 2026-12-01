import React from 'react';
import { lazy } from 'react';
import AdminDashboardLayout from './AdminDashboardLayout.jsx';
import AdminDashboardOverview from '../../AdminDashboardOverview.jsx';

function getAdminPage(slug) {
  const pages = {
    overview: AdminDashboardOverview,
  };

  return pages[slug] || AdminDashboardOverview;
}

function AdminDashboardPage({ initialSlug = 'overview' }) {
  const [currentSlug, setCurrentSlug] = React.useState(initialSlug);
  const PageComponent = getAdminPage(currentSlug);

  return (
    <AdminDashboardLayout
      pageTitle={currentSlug === 'overview' ? 'Dashboard Overview' : `${currentSlug.replace(/-/g, ' ').title}`}
      pageEyebrow="ADMIN CONSOLE"
    >
      <PageComponent />
    </AdminDashboardLayout>
  );
}

export default AdminDashboardPage;