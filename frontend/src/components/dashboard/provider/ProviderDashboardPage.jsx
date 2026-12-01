import React from 'react';
import { lazy } from 'react';
import ProviderDashboardLayout from '../../layout/ProviderDashboardLayout.jsx';
import ProviderEventWorkspace from '../../ProviderEventWorkspace.jsx';

function getProviderPage(view) {
  const pages = {
    overview: ProviderEventWorkspace,
    events: ProviderEventWorkspace,
    calendar: ProviderEventWorkspace,
    services: ProviderEventWorkspace,
    favorites: ProviderEventWorkspace,
    bookings: ProviderEventWorkspace,
    quotations: ProviderEventWorkspace,
    budget: ProviderEventWorkspace,
    coordination: ProviderEventWorkspace,
    guests: ProviderEventWorkspace,
    messages: ProviderEventWorkspace,
    notifications: ProviderEventWorkspace,
    reports: ProviderEventWorkspace,
    profile: ProviderEventWorkspace,
    'account-settings': ProviderEventWorkspace,
  };

  return pages[view] || ProviderEventWorkspace;
}

function ProviderDashboardPage({ initialView = 'overview' }) {
  const [currentView, setCurrentView] = React.useState(initialView);
  const PageComponent = getProviderPage(currentView);

  return (
    <ProviderDashboardLayout
      pageTitle={currentView === 'overview' ? 'Dashboard Overview' : `${currentView.replace(/-/g, ' ').title}`}
      pageEyebrow="PROVIDER WORKSPACE"
    >
      <PageComponent
        view={currentView}
        api={{ get: () => Promise.resolve({ data: [] }) }}
        user={{ role: 'provider' }}
      />
    </ProviderDashboardLayout>
  );
}

export default ProviderDashboardPage;