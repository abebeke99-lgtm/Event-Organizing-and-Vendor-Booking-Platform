import { useEffect, useState, useRef } from 'react';
import apiClient from './api/axios.js';
import { hasAdminPermission } from './adminNavigation.js';
import { translate, useLanguage } from './language.js';

function LoadingUsersTable() {
  return (
    <section className="dashboard-skeleton" aria-label="Loading users table">
      <div className="dashboard-skeleton-table"/>
    </section>
  );
}

function EmptyUsersTable() {
  return (
    <section className="empty" role="status">
      <strong>No users found</strong>
    </section>
  );
}

function UserRow({ user }) {
  const formatRole = (rolesString) => {
    const roles = rolesString.split(',').map((r) => r.trim());
    const roleMap = {
      admin: 'Administrator',
      super administrator: 'Super Administrator',
      provider: 'Provider',
      customer: 'Customer',
    };
    return roles.map((r) => roleMap[r] || r).join(', ');
  };

  return (
    <tr key={user.id}>
      <td>{user.full_name || '—'}</td>
      <td>{user.email || '—'}</td>
      <td>{formatRole(user.roles || '')}</td>
      <td>{user.status || '—'}</td>
      <td>{user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}</td>
    </tr>
  );
}

export default function AdminUsersList({ onNavigate }) {
  const language = useLanguage();
  const t = (key) => translate(key, language);
  const [users, setUsers] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    setLoading(true);
    const id = requestId.current + 1;
    requestId.current = id;
    let timedOut = false;

    const timeout = window.setTimeout(() => {
      timedOut = true;
      abort();
    }, 10_000);

    apiClient.get('/admin/users', {
      params: {
        page,
        pageSize,
        q: search,
        status: statusFilter,
        role: roleFilter,
      },
      signal: {
        aborted: () => timedOut,
        abort: () => {
          timedOut = true;
          window.clearTimeout(timeout);
        },
      },
    })
      .then((response) => {
        if (!timedOut) {
          setUsers(response.data.data || []);
          setTotal(response.data.pagination?.total || 0);
        }
      })
      .catch((issue) => {
        if (!timedOut) {
          setError(issue.message || 'Failed to load users.');
        }
      })
      .finally(() => {
        if (!timedOut) {
          window.clearTimeout(timeout);
          setLoading(false);
        }
      });

    return () => {
      window.clearTimeout(timeout);
      abort();
    };
  }, [page, pageSize, search, statusFilter, roleFilter]);

  const handleApprove = async (userId) => {
    try {
      setLoading(true);
      const id = requestId.current + 1;
      requestId.current = id;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        window.clearTimeout(timeout);
      }, 10_000);

      await apiClient.patch(`/admin/users/${userId}/role`, {}, {
        params: { role_id: 1 }, // Provider role ID
        signal: {
          aborted: () => timedOut,
          abort: () => {
            timedOut = true;
            window.clearTimeout(timeout);
          },
        },
      });

      if (!timedOut) {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, role: 'Provider' } : u))
        );
      }
    } catch (err) {
      if (!timedOut) {
        setError('Failed to approve provider.');
      }
    } finally {
      if (!timedOut) {
        window.clearTimeout(timeout);
        setLoading(false);
      }
    }
  };

  const handleReject = async (userId) => {
    try {
      setLoading(true);
      const id = requestId.current + 1;
      requestId.current = id;
      let timedOut = false;
      const timeout = window.setTimeout(() => {
        timedOut = true;
        window.clearTimeout(timeout);
      }, 10_000);

      await apiClient.patch(`/admin/users/${userId}/status`, { status: 'suspended' });

      if (!timedOut) {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, status: 'suspended' } : u))
        );
      }
    } catch (err) {
      if (!timedOut) {
        setError('Failed to suspend user.');
      }
    } finally {
      if (!timedOut) {
        window.clearTimeout(timeout);
        setLoading(false);
      }
    }
  };

  if (loading && users.length === 0) return <LoadingUsersTable />;
  if (error && users.length === 0) {
    return (
      <section className="dashboard-error-card" role="alert">
        <strong>Failed to load users</strong>
        <p>{error}</p>
        <button className="button secondary" type="button" onClick={() => setError('')}>Retry</button>
      </section>
    );
  }
  if (users.length === 0) return <EmptyUsersTable />;

  const setupColumns = [
    { key: 'full_name', label: 'Full Name' },
    { key: 'email', label: 'Email' },
    { key: 'roles', label: 'Role' },
    { key: 'status', label: 'Status' },
    { key: 'created_at', label: 'Registration Date' },
  ];

  return (
    <div className="admin-users-management">
      <header className="page-header">
        <h2>User Management</h2>
        <p>Registered users including Administrators, Providers, and Customers</p>
      </header>

      <section className="panel dashboard-filter" aria-label="Users filter controls">
        <div className="dashboard-filter-row">
          <div className="field">
            <label>Search</label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or email..."
            />
          </div>
          <div className="field">
            <label>Status</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="pending">Pending</option>
            </select>
          </div>
          <div className="field">
            <label>Role</label>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
            >
              <option value="">All</option>
              <option value="admin">Administrator</option>
              <option value="provider">Provider</option>
              <option value="customer">Customer</option>
            </select>
          </div>
        </div>
      </section>

      <section className="panel dashboard-table">
        <table>
          <thead>
            <tr>
              {setupColumns.map((col) => (
                <th key={col.key}>{col.label}</th>
              ))}
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>{user.full_name || '—'}</td>
                <td>{user.email || '—'}</td>
                <td>{user.roles ? user.roles.split(',').map((r) => r.trim()).join(', ') : '—'}</td>
                <td>{user.status || '—'}</td>
                <td>
                  {user.created_at
                    ? new Date(user.created_at).toLocaleDateString()
                    : '—'}
                </td>
                <td>
                  {user.status === 'active' ? (
                    <button
                      className="button tiny"
                      onClick={() => handleReject(user.id)}
                      title="Suspend user"
                    >
                      Suspend
                    </button>
                  ) : (
                    <button className="button tiny" title="Reactivate user">
                      Reactivate
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="dashboard-pagination" aria-label="Users pagination">
          <span>
            Showing {Math.min((page - 1) * pageSize + users.length, total)} of {total} users
          </span>
          <button
            className="button secondary"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={page <= 1}
          >
            Previous
          </button>
          <button
            className="button secondary"
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      </section>

      {error && <div className="dashboard-error-card" role="alert"><strong>Error:</strong> {error}</div>}
    </div>
  );
}
