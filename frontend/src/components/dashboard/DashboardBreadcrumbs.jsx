import React from 'react';

function DashboardBreadcrumbs({ items }) {
  return (
    <nav aria-label="breadcrumb" className="dashboard-breadcrumbs">
      <ol className="flex flex-col sm:flex-row gap-2 text-sm mb-4">
        {items.map((item, index) => (
          <li key={`breadcrumb-${index}`} className="flex items-center">
            {index > 0 && <span className="text-eventhub-muted">/</span>}
            {item.current ? (
              <span aria-current="page" className="font-medium text-eventhub-text truncate">
                {item.label}
              </span>
            ) : (
              <a href={item.href} className="hover:text-eventhub-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-eventhub-focus">
                {item.label}
              </a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export default DashboardBreadcrumbs;