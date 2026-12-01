import React from 'react';
import { lazy } from 'react';
import CustomerDashboardLayout from '../../layout/CustomerDashboardLayout.jsx';
import CustomerWorkspace from '../../CustomerWorkspace.jsx';

function getCustomerPage(view) {
  const pages = {
    overview: CustomerWorkspace,
    services: CustomerWorkspace,
    vendors: CustomerWorkspace,
    bookings: CustomerWorkspace,
    payments: CustomerWorkspace,
    messages: CustomerWorkspace,
    notifications: CustomerWorkspace,
    profile: CustomerWorkspace,
    'account-settings': CustomerWorkspace,
  };

  return pages[view] || CustomerWorkspace;
}

function CustomerDashboardPage({ initialView = 'overview' }) {
  const [currentView, setCurrentView] = React.useState(initialView);
  const PageComponent = getCustomerPage(currentView);

  return (
    <CustomerDashboardLayout
      pageTitle={currentView === 'overview' ? 'Dashboard' : `${currentView.replace(/-/g, ' ').title}`}
      pageEyebrow="EVENTHUB"
    >
      <PageComponent
        view={currentView}
        user={{ role: 'customer' }}
      />
    </CustomerDashboardLayout>
  );
}

export default CustomerDashboardPage;