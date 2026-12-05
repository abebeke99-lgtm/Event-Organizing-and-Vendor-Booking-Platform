import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Check, ChevronLeft, ChevronRight, Eye, KeyRound, LockKeyhole, Pencil, Plus, RotateCcw, Save, Search, Shield, ShieldCheck, Trash2, UserPlus, Users, X } from 'lucide-react';
import apiClient from './api/axios.js';
import './adminRoleManagement.css';

const PAGE_SIZE = 10;
const ROLE_CATEGORIES = [
  { label: 'Dashboard Permissions', modules: ['dashboard'] },
  { label: 'User Management Permissions', modules: ['users'] },
  { label: 'Role & Permission Permissions', modules: ['roles', 'permissions'] },
  { label: 'Provider Management Permissions', modules: ['vendors', 'services'] },
  { label: 'Event Management Permissions', modules: ['events'] },
  { label: 'Booking Management Permissions', modules: ['bookings', 'quotations'] },
  { label: 'Payment Management Permissions', modules: ['payments'] },
  { label: 'Reports & Analytics Permissions', modules: ['reports'] },
  { label: 'Profile Management Permissions', modules: ['profile'] },
  { label: 'System Settings Permissions', modules: ['settings', 'system'] },
];
const ROLE_CARD_DETAILS = {
  admin: {
    description: 'Protected administrator access to authorized platform controls.',
    badge: 'Protected access',
    icon: ShieldCheck,
  },
  provider: {
    description: 'Manage provider services, events, bookings, and earnings.',
    badge: 'Provider access',
    icon: KeyRound,
  },
  customer: {
    description: 'Discover services and manage personal events and bookings.',
    badge: 'Customer access',
    icon: Users,
  },
};
const ROLE_MANAGEMENT_TABS = [
  { id: 'roles', label: 'All Roles', count: 'roles' },
  { id: 'permissions', label: 'Role Permissions', count: 'permissions' },
  { id: 'groups', label: 'Permission Groups', count: 'groups' },
  { id: 'assign', label: 'Assign Roles', count: 'assignedUsers' },
];

function useAdminSearchParams() {
  const [searchParams, setSearchParamsState] = useState(() => new URLSearchParams(window.location.search));

  useEffect(() => {
    const syncSearchParams = () => setSearchParamsState(new URLSearchParams(window.location.search));
    window.addEventListener('popstate', syncSearchParams);
    return () => window.removeEventListener('popstate', syncSearchParams);
  }, []);

  const setSearchParams = useCallback((update, { replace = false } = {}) => {
    const current = new URLSearchParams(window.location.search);
    const next = typeof update === 'function' ? update(current) : update;
    const query = next.toString();
    const path = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (path === `${window.location.pathname}${window.location.search}`) return;
    window.history[replace ? 'replaceState' : 'pushState']({}, '', path);
    setSearchParamsState(new URLSearchParams(next));
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, []);

  return [searchParams, setSearchParams];
}

function roleTabFromSearch(searchParams) {
  const value = searchParams.get('tab');
  return ROLE_MANAGEMENT_TABS.some((tab) => tab.id === value) ? value : 'roles';
}

function RoleManagementSkeleton({ label, lines = 4 }) {
  return <div className="rm-skeleton-list" role="status" aria-label={label}>
    {Array.from({ length: lines }, (_, index) => <span className="rm-skeleton-line" key={index}/>)}
  </div>;
}

function roleKind(role) {
  const name = String(role?.name || '').trim().toLowerCase();
  if (['admin', 'administrator', 'super administrator'].includes(name)) return 'admin';
  if (['provider', 'vendor', 'organizer', 'event organizer'].includes(name)) return 'provider';
  if (['customer', 'visitor'].includes(name)) return 'customer';
  return '';
}

function isProtectedRole(role) {
  return Boolean(role?.is_admin || role?.is_super_admin) || roleKind(role) === 'admin';
}

function displayRoleName(role) {
  return roleKind(role) === 'admin' ? 'Administrator' : role?.name;
}

function isProtectedPermission(permissionKey) {
  return /^(admin[:.]|roles\.|permissions\.|system\.|settings\.)/i.test(permissionKey)
    || /\.(?:manage|delete|export|refund|security)$/i.test(permissionKey);
}

function errorMessage(error, fallback) {
  return error?.response?.data?.error || error?.message || fallback;
}

function permissionLabel(permission) {
  const actionLabels = {
    view: 'View',
    create: 'Create',
    edit: 'Edit',
    delete: 'Delete',
    approve: 'Approve',
    export: 'Export',
    manage: 'Manage',
  };
  return actionLabels[permission.action] || permission.action.replaceAll('_', ' ');
}

function moduleLabel(value) {
  const labels = {
    dashboard: 'Dashboard',
    users: 'User Management',
    roles: 'Role and Permission Management',
    permissions: 'Role and Permission Management',
    vendors: 'Provider Management',
    events: 'Event Management',
    services: 'Service Management',
    bookings: 'Booking Management',
    quotations: 'Booking Management',
    payments: 'Payment Management',
    reports: 'Reports and Analytics',
    categories: 'Service Management',
    content: 'Content Management',
    posts: 'Content Management',
    notifications: 'Notifications',
    messages: 'Notifications and Messages',
    contact: 'Notifications and Messages',
    complaints: 'Notifications and Messages',
    reviews: 'Notifications and Messages',
    settings: 'System Settings',
    system: 'System Settings',
    audit_logs: 'Security and Audit Logs',
    profile: 'User Management',
  };
  return labels[value] || value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function can(user, permission) {
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  return permissions.includes('*') || permissions.includes('admin:*') || permissions.includes(permission);
}

function RoleEditor({ role, permissions, allowedKeys, initialKeys, busy, onClose, onSave }) {
  const [name, setName] = useState(role?.name || '');
  const [description, setDescription] = useState(role?.description || '');
  const [active, setActive] = useState(role?.is_active ?? true);
  const [selected, setSelected] = useState(initialKeys);
  const [formError, setFormError] = useState('');
  const allowed = useMemo(() => new Set(allowedKeys), [allowedKeys]);
  const groups = useMemo(() => permissions.reduce((result, permission) => {
    const label = moduleLabel(permission.module);
    result[label] ||= [];
    result[label].push(permission);
    return result;
  }, {}), [permissions]);

  function canSelect(permission) {
    return allowed.has(permission.permission_key)
      && !permission.critical
      && (permission.action === 'view' || allowed.has(`${permission.module}.view`));
  }

  function togglePermission(permission) {
    const key = permission.permission_key;
    if (!canSelect(permission)) return;
    setSelected((current) => {
      if (current.includes(key)) {
        const [module] = key.split('.');
        if (permission.action === 'view') {
          return current.filter((entry) => entry !== key && !entry.startsWith(`${module}.`));
        }
        return current.filter((entry) => entry !== key);
      }
      const next = new Set(current);
      const [module] = key.split('.');
      if (permission.action !== 'view' && allowed.has(`${module}.view`)) next.add(`${module}.view`);
      next.add(key);
      return [...next];
    });
  }

  function setModulePermissions(rows, checked) {
    const mutable = rows.filter(canSelect);
    const module = rows[0]?.module;
    setSelected((current) => {
      if (!module) return current;
      const next = new Set(current);
      if (checked) {
        for (const permission of mutable) next.add(permission.permission_key);
        if (mutable.some((permission) => permission.action !== 'view') && allowed.has(`${module}.view`)) {
          next.add(`${module}.view`);
        }
      } else {
        for (const permission of rows) next.delete(permission.permission_key);
      }
      return [...next];
    });
  }

  function selectAll(checked) {
    if (!checked) {
      setSelected([]);
      return;
    }
    const keys = permissions
      .filter(canSelect)
      .map((permission) => permission.permission_key);
    const selectedKeys = new Set(keys);
    for (const permission of permissions) {
      if (selectedKeys.has(permission.permission_key) && permission.action !== 'view'
        && allowed.has(`${permission.module}.view`)) {
        selectedKeys.add(`${permission.module}.view`);
      }
    }
    setSelected([...selectedKeys]);
  }

  function selectViewOnly() {
    setSelected(permissions
      .filter((permission) => permission.action === 'view' && canSelect(permission))
      .map((permission) => permission.permission_key));
  }

  function reset() {
    setName(role?.name || '');
    setDescription(role?.description || '');
    setActive(role?.is_active ?? true);
    setSelected(initialKeys);
    setFormError('');
  }

  async function submit(event) {
    event.preventDefault();
    setFormError('');
    if (!name.trim()) {
      setFormError('Role name is required.');
      return;
    }
    await onSave({
      name: name.trim(),
      description: description.trim() || null,
      is_active: active,
      permission_keys: selected,
    }, setFormError);
  }

  return (
    <div className="rm-overlay" onMouseDown={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section className="rm-editor" role="dialog" aria-modal="true" aria-labelledby="rm-editor-title">
        <header className="rm-editor-head">
          <div><p className="eyebrow">ROLE CONFIGURATION</p><h2 id="rm-editor-title">{role ? 'Edit role' : 'Create role'}</h2></div>
          <button type="button" className="icon-button" aria-label="Close dialog" disabled={busy} onClick={onClose}><X size={18}/></button>
        </header>
        <form onSubmit={submit}>
          <div className="rm-editor-body">
            {formError && <div className="alert error" role="alert">{formError}</div>}
            <div className="rm-role-fields">
              <label>Role name<input autoFocus maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Support Manager"/></label>
              <label>Description<input maxLength={255} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this role is responsible for"/></label>
              <label className="rm-active-toggle"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)}/> Active</label>
            </div>
            <section className="rm-editor-permissions">
              <div className="rm-editor-permission-heading">
                <div><h3>Permissions</h3><span>{selected.length} selected · {permissions.length} available</span></div>
                <div className="rm-matrix-actions">
                  <button type="button" className="text-action" onClick={() => selectAll(true)}>Select all</button>
                  <button type="button" className="text-action" onClick={selectViewOnly}>View only</button>
                  <button type="button" className="text-action" onClick={() => selectAll(false)}>Deselect all</button>
                </div>
              </div>
              {Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([module, rows]) => {
                const selectable = rows.filter((permission) => allowed.has(permission.permission_key) && !permission.critical);
                const allChecked = selectable.length > 0 && selectable.every((permission) => selected.includes(permission.permission_key));
                return <section className="rm-editor-module" key={module}>
                  <header><strong>{moduleLabel(module)}</strong><label><input type="checkbox" checked={allChecked} disabled={!selectable.length || busy} onChange={(event) => setModulePermissions(rows, event.target.checked)}/> Select module</label></header>
                  <div className="rm-editor-checks">{rows.map((permission) => {
                    const checked = selected.includes(permission.permission_key);
                    const permitted = canSelect(permission);
                    return <label className={`rm-permission-option ${!permitted ? 'locked' : ''}`} key={permission.permission_key}>
                      <input type="checkbox" checked={checked} disabled={!permitted || busy} onChange={() => togglePermission(permission)}/>
                      <span className="rm-checkbox-mark"><Check size={12}/></span>
                      <span><strong>{permissionLabel(permission)}</strong><small>{permission.description || moduleLabel(permission.module)}</small></span>
                    </label>;
                  })}</div>
                </section>;
              })}
            </section>
          </div>
          <footer className="rm-editor-foot">
            <button type="button" className="button secondary rm-reset" disabled={busy} onClick={reset}>Reset</button>
            <button type="button" className="button secondary" disabled={busy} onClick={onClose}>Cancel</button>
            <button type="submit" className="button" disabled={busy}>{busy ? 'Saving…' : role ? 'Save changes' : 'Create role'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function AdminRoleManagement({ user, activeView = 'roles' }) {
  const [searchParams, setSearchParams] = useAdminSearchParams();
  const activeTab = activeView === 'access-control' ? 'access-control' : roleTabFromSearch(searchParams);
  const [roles, setRoles] = useState([]);
  const [summaryRoles, setSummaryRoles] = useState([]);
  const [summaryRoleCount, setSummaryRoleCount] = useState(0);
  const [permissions, setPermissions] = useState([]);
  const [rolesSummaryLoaded, setRolesSummaryLoaded] = useState(false);
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);
  const [roleUsers, setRoleUsers] = useState([]);
  const [userCandidates, setUserCandidates] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, total: 0 });
  const [userPagination, setUserPagination] = useState({ page: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [selectedRoleId, setSelectedRoleId] = useState(() => new URLSearchParams(window.location.search).get('role') || '');
  const [loading, setLoading] = useState(true);
  const [usersLoading, setUsersLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState(null);
  const [editorPermissions, setEditorPermissions] = useState([]);
  const [editorAllowedKeys, setEditorAllowedKeys] = useState([]);
  const [editorInitialKeys, setEditorInitialKeys] = useState([]);
  const [assignmentRole, setAssignmentRole] = useState(null);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [usersSearch, setUsersSearch] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [matrixRoleId, setMatrixRoleId] = useState(() => new URLSearchParams(window.location.search).get('role') || '');
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [matrixOriginal, setMatrixOriginal] = useState([]);
  const [matrixDraft, setMatrixDraft] = useState([]);
  const [matrixAllowedKeys, setMatrixAllowedKeys] = useState([]);
  const [matrixSearch, setMatrixSearch] = useState('');
  const activeTabRef = useRef(activeTab);
  const matrixDirtyRef = useRef(false);
  const internalPopStateRef = useRef(false);
  const popStateReadyRef = useRef(false);
  const currentLocationRef = useRef(`${window.location.pathname}${window.location.search}`);

  const selectedRole = roles.find((role) => String(role.id) === String(selectedRoleId))
    || summaryRoles.find((role) => String(role.id) === String(selectedRoleId))
    || null;
  const selectedMatrixRole = summaryRoles.find((role) => String(role.id) === String(matrixRoleId))
    || roles.find((role) => String(role.id) === String(matrixRoleId))
    || null;
  const pageCount = Math.max(1, Math.ceil(pagination.total / PAGE_SIZE));
  const userPageCount = Math.max(1, Math.ceil(userPagination.total / PAGE_SIZE));
  const canCreate = can(user, 'roles.create');
  const canEdit = can(user, 'roles.edit');
  const canManagePermissions = can(user, 'roles.manage');
  const canDelete = can(user, 'roles.delete');
  const canAssign = can(user, 'users.manage');
  const matrixDirty = matrixOriginal.length !== matrixDraft.length
    || matrixOriginal.some((key) => !matrixDraft.includes(key));
  activeTabRef.current = activeTab;
  matrixDirtyRef.current = matrixDirty;
  const writeSearchParams = useCallback((update, options) => {
    const current = new URLSearchParams(window.location.search);
    const next = typeof update === 'function' ? update(current) : update;
    const query = next.toString();
    const nextPath = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (nextPath === `${window.location.pathname}${window.location.search}`) return;
    internalPopStateRef.current = popStateReadyRef.current;
    setSearchParams(next, options);
  }, [setSearchParams]);

  useEffect(() => {
    const rawTab = searchParams.get('tab');
    if (activeView !== 'access-control' && rawTab !== activeTab) {
      writeSearchParams((current) => {
        current.set('tab', activeTab);
        return current;
      }, { replace: true });
    }
  }, [activeTab, activeView, searchParams, writeSearchParams]);

  useEffect(() => {
    currentLocationRef.current = `${window.location.pathname}${window.location.search}`;
  }, [activeTab, activeView, searchParams]);

  useEffect(() => {
    const handlePopState = () => {
      if (internalPopStateRef.current) {
        internalPopStateRef.current = false;
        return;
      }
      const nextTab = roleTabFromSearch(new URLSearchParams(window.location.search));
      if (activeTabRef.current === 'permissions' && matrixDirtyRef.current && nextTab !== 'permissions'
        && !window.confirm('Discard unsaved permission changes?')) {
        window.history.pushState({}, '', currentLocationRef.current);
        internalPopStateRef.current = true;
        window.dispatchEvent(new PopStateEvent('popstate'));
        return;
      }
      currentLocationRef.current = `${window.location.pathname}${window.location.search}`;
    };
    const handleAppNavigation = (event) => {
      if (activeTabRef.current !== 'permissions' || !matrixDirtyRef.current) return;
      if (event.detail?.destination === 'logout') {
        event.detail.hasUnsavedChanges = true;
        return;
      }
      if (!window.confirm('Discard unsaved permission changes?')) {
        event.preventDefault();
        return;
      }
      internalPopStateRef.current = true;
    };
    const handleBeforeUnload = (event) => {
      if (activeTabRef.current !== 'permissions' || !matrixDirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('eventhub-before-app-navigation', handleAppNavigation);
    window.addEventListener('beforeunload', handleBeforeUnload);
    popStateReadyRef.current = true;
    return () => {
      popStateReadyRef.current = false;
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('eventhub-before-app-navigation', handleAppNavigation);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  const loadSummary = useCallback(async ({ includeRoles = true, includePermissions = true } = {}) => {
    setSummaryLoading(true);
    try {
      const [roleResponse, permissionResponse] = await Promise.all([
        includeRoles
          ? apiClient.get('/admin/roles', { params: { page: 1, pageSize: 100 } })
          : Promise.resolve(null),
        includePermissions ? apiClient.get('/admin/permissions') : Promise.resolve(null),
      ]);
      if (roleResponse) {
        const nextRoles = roleResponse.data.data;
        const queryRoleId = new URLSearchParams(window.location.search).get('role');
        const fallbackRole = nextRoles.find((role) => String(role.id) === queryRoleId)
          || nextRoles.find((role) => !isProtectedRole(role))
          || nextRoles[0];
        setSummaryRoles(nextRoles);
        setSummaryRoleCount(Number(roleResponse.data.pagination?.total) || nextRoles.length);
        setRolesSummaryLoaded(true);
        setRoles((current) => current.map((role) => {
          const updated = nextRoles.find((item) => String(item.id) === String(role.id));
          return updated
            ? { ...role, user_count: updated.user_count, permission_count: updated.permission_count }
            : role;
        }));
        setMatrixRoleId((current) => (nextRoles.some((role) => String(role.id) === String(current))
          || current && current === queryRoleId)
          ? current
          : String(fallbackRole?.id || ''));
        setSelectedRoleId((current) => (nextRoles.some((role) => String(role.id) === String(current))
          || current && current === queryRoleId)
          ? current
          : String(fallbackRole?.id || ''));
      }
      if (permissionResponse) {
        setPermissions(permissionResponse.data.data);
        setPermissionsLoaded(true);
      }
    } catch (issue) {
      setError(errorMessage(issue, 'Unable to load role and permission summary.'));
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeView === 'access-control' || ['roles', 'permissions', 'groups', 'assign'].includes(activeTab)) {
      loadSummary({
        includeRoles: activeTab !== 'groups',
        includePermissions: activeTab !== 'assign',
      });
    }
  }, [activeTab, activeView, loadSummary]);

  const loadRoles = useCallback(async (nextPage = page) => {
    setLoading(true);
    setError('');
    try {
      const response = await apiClient.get('/admin/roles', {
        params: {
          page: nextPage,
          pageSize: PAGE_SIZE,
          ...(search ? { q: search } : {}),
          ...(status ? { status } : {}),
          sortBy,
          sortDirection,
        },
      });
      setRoles(response.data.data);
      setPagination(response.data.pagination);
      setSelectedRoleId((current) => response.data.data.some((role) => String(role.id) === String(current))
        ? String(current)
        : String(response.data.data[0]?.id || ''));
    } catch (issue) {
      setError(errorMessage(issue, 'Unable to load roles.'));
    } finally {
      setLoading(false);
    }
  }, [page, search, sortBy, sortDirection, status]);

  useEffect(() => {
    if (activeTab !== 'roles' || activeView === 'access-control') return;
    loadRoles(page);
  }, [activeTab, activeView, loadRoles, page]);

  const loadRoleUsers = useCallback(async (roleId, nextPage = 1, q = '') => {
    if (!roleId) {
      setRoleUsers([]);
      setUserPagination({ page: 1, total: 0 });
      return;
    }
    setUsersLoading(true);
    try {
      const response = await apiClient.get(`/admin/roles/${roleId}/users`, {
        params: { page: nextPage, pageSize: PAGE_SIZE, ...(q ? { q } : {}) },
      });
      setRoleUsers(response.data.data);
      setUserPagination(response.data.pagination);
    } catch (issue) {
      setError(errorMessage(issue, 'Unable to load role members.'));
    } finally {
      setUsersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'assign' && activeView !== 'access-control' && canAssign && selectedRoleId) {
      loadRoleUsers(selectedRoleId);
    }
  }, [activeTab, activeView, canAssign, loadRoleUsers, selectedRoleId]);

  useEffect(() => {
    if (activeTab !== 'assign' || activeView === 'access-control' || !selectedRole || !isProtectedRole(selectedRole)) return;
    const firstAssignableRole = summaryRoles.find((role) => !isProtectedRole(role));
    if (firstAssignableRole) {
      setSelectedRoleId(String(firstAssignableRole.id));
      writeSearchParams((current) => {
        current.set('role', String(firstAssignableRole.id));
        return current;
      }, { replace: true });
    }
  }, [activeTab, activeView, selectedRole, summaryRoles, writeSearchParams]);

  useEffect(() => {
    const queryRoleId = searchParams.get('role');
    if (!queryRoleId) return;
    setMatrixRoleId(queryRoleId);
    setSelectedRoleId(queryRoleId);
  }, [searchParams]);

  useEffect(() => {
    if (activeTab !== 'permissions' || activeView === 'access-control' || !matrixRoleId || summaryLoading
      || !selectedMatrixRole) {
      setMatrixOriginal([]);
      setMatrixDraft([]);
      setMatrixAllowedKeys([]);
      setMatrixLoading(false);
      return undefined;
    }
    let active = true;
    setMatrixLoading(true);
    apiClient.get(`/admin/roles/${matrixRoleId}/permissions`)
      .then((response) => {
        if (!active) return;
        const currentKeys = response.data.data.permission_keys || [];
        setMatrixOriginal(currentKeys);
        setMatrixDraft(currentKeys);
        setMatrixAllowedKeys(response.data.data.allowed_permission_keys || []);
      })
      .catch((issue) => {
        if (active) setError(errorMessage(issue, 'Unable to load the permission matrix.'));
      })
      .finally(() => {
        if (active) setMatrixLoading(false);
      });
    return () => { active = false; };
  }, [activeTab, activeView, matrixRoleId, selectedMatrixRole, summaryLoading]);

  async function openEditor(role = null) {
    setError('');
    setEditor(null);
    setSaving(true);
    try {
      const permissionResponse = await apiClient.get('/admin/permissions');
      setEditorPermissions(permissionResponse.data.data);
      if (role) {
        const detailResponse = await apiClient.get(`/admin/roles/${role.id}/permissions`);
        setEditorAllowedKeys(detailResponse.data.data.allowed_permission_keys);
        setEditorInitialKeys(detailResponse.data.data.permission_keys);
      } else {
        setEditorAllowedKeys(permissionResponse.data.data
          .filter((permission) => permission.assignable)
          .map((permission) => permission.permission_key));
        setEditorInitialKeys([]);
      }
      setEditor(role || {});
    } catch (issue) {
      setError(errorMessage(issue, 'Unable to load permission options.'));
    } finally {
      setSaving(false);
    }
  }

  async function saveRole(values, setFormError) {
    const permissionsChanged = editor?.id
      ? editorInitialKeys.length !== values.permission_keys.length
        || editorInitialKeys.some((key) => !values.permission_keys.includes(key))
      : values.permission_keys.length > 0;
    if (permissionsChanged && !canManagePermissions && !user?.permissions?.includes('*')) {
      setFormError('You need roles.manage permission to change role permissions.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (editor?.id) {
        await apiClient.patch(`/admin/roles/${editor.id}`, values);
      } else {
        await apiClient.post('/admin/roles', values);
      }
      setNotice(editor?.id ? 'Role updated successfully.' : 'Role created successfully.');
      setEditor(null);
      await Promise.all([loadRoles(page), loadSummary()]);
    } catch (issue) {
      setFormError(errorMessage(issue, 'The role could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  async function updateRoleStatus(role) {
    const isActive = !role.is_active;
    if (!window.confirm(`${isActive ? 'Activate' : 'Deactivate'} the ${role.name} role?`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.patch(`/admin/roles/${role.id}/status`, { is_active: isActive });
      setNotice(`${role.name} is now ${isActive ? 'active' : 'inactive'}.`);
      await Promise.all([loadRoles(page), loadSummary()]);
    } catch (issue) {
      setError(errorMessage(issue, 'The role status could not be changed.'));
    } finally {
      setSaving(false);
    }
  }

  async function deleteRole(role) {
    if (!window.confirm(`Permanently delete the ${role.name} role? This cannot be undone.`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await apiClient.delete(`/admin/roles/${role.id}`);
      setNotice(`${role.name} was deleted.`);
      await Promise.all([loadRoles(page), loadSummary()]);
    } catch (issue) {
      setError(errorMessage(issue, 'The role could not be deleted.'));
    } finally {
      setSaving(false);
    }
  }

  async function openAssignment(role) {
    setAssignmentRole(role);
    setSelectedUserId('');
    setUsersSearch('');
    setSaving(true);
    setError('');
    try {
      const candidateResponse = await apiClient.get('/admin/roles/assignable-users', { params: { page: 1, pageSize: 100 } });
      setUserCandidates(candidateResponse.data.data);
    } catch (issue) {
      setError(errorMessage(issue, 'Unable to load users for assignment.'));
      setAssignmentRole(null);
    } finally {
      setSaving(false);
    }
  }

  async function assignUser(event) {
    event.preventDefault();
    if (!assignmentRole || !selectedUserId) return;
    const candidate = userCandidates.find((item) => String(item.id) === String(selectedUserId));
    if (!window.confirm(`Assign ${candidate?.full_name || 'this user'} to ${assignmentRole.name}? This replaces their current role and revokes active sessions.`)) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.post(`/admin/roles/${assignmentRole.id}/users`, { user_id: Number(selectedUserId) });
      setNotice(`User assigned to ${assignmentRole.name}.`);
      setAssignmentRole(null);
      await Promise.all([
        loadRoleUsers(assignmentRole.id),
        loadSummary({ includeRoles: true, includePermissions: false }),
      ]);
    } catch (issue) {
      setError(errorMessage(issue, 'The user could not be assigned.'));
    } finally {
      setSaving(false);
    }
  }

  async function removeUser(role, member) {
    if (!window.confirm(`Remove ${member.full_name} from ${role.name}?`)) return;
    setSaving(true);
    setError('');
    try {
      await apiClient.delete(`/admin/roles/${role.id}/users/${member.id}`);
      setNotice(`${member.full_name} was removed from ${role.name}.`);
      await Promise.all([
        loadRoleUsers(role.id, userPagination.page, usersSearch.trim()),
        loadSummary({ includeRoles: true, includePermissions: false }),
      ]);
    } catch (issue) {
      setError(errorMessage(issue, 'The role assignment could not be removed.'));
    } finally {
      setSaving(false);
    }
  }

  async function searchMembers(event) {
    event.preventDefault();
    if (selectedRole) loadRoleUsers(selectedRole.id, 1, usersSearch.trim());
  }

  async function searchRoles(event) {
    event.preventDefault();
    setPage(1);
    setSearch(query.trim());
  }

  function canLeaveTab(nextTab) {
    return activeTab !== 'permissions' || nextTab === 'permissions' || !matrixDirty
      || window.confirm('Discard unsaved permission changes?');
  }

  function navigateToTab(nextTab, roleId) {
    if (!ROLE_MANAGEMENT_TABS.some((tab) => tab.id === nextTab) || nextTab === 'assign' && !canAssign) return false;
    if (!canLeaveTab(nextTab)) return false;
    if (roleId !== undefined && roleId !== null) {
      setMatrixRoleId(String(roleId));
      setSelectedRoleId(String(roleId));
    }
    setMatrixSearch('');
    writeSearchParams((current) => {
      current.set('tab', nextTab);
      if (roleId !== undefined && roleId !== null) current.set('role', String(roleId));
      return current;
    });
    return true;
  }

  function updateSelectedRoleQuery(roleId) {
    writeSearchParams((current) => {
      current.set('role', String(roleId));
      return current;
    }, { replace: true });
  }

  function handleTabKeyDown(event) {
    const enabledTabs = ROLE_MANAGEMENT_TABS.filter((tab) => tab.id !== 'assign' || canAssign);
    const currentIndex = enabledTabs.findIndex((tab) => tab.id === activeTab);
    if (currentIndex < 0) return;
    const nextIndex = event.key === 'ArrowRight'
      ? (currentIndex + 1) % enabledTabs.length
      : event.key === 'ArrowLeft'
        ? (currentIndex - 1 + enabledTabs.length) % enabledTabs.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? enabledTabs.length - 1
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextTab = enabledTabs[nextIndex];
    if (navigateToTab(nextTab.id)) {
      document.querySelector(`[data-role-tab="${nextTab.id}"]`)?.focus();
    }
  }

  function chooseMatrixRole(nextRoleId) {
    if (String(nextRoleId) === String(matrixRoleId)) return;
    if (matrixDirty && !window.confirm('Discard unsaved permission changes?')) return;
    setMatrixRoleId(String(nextRoleId));
    setSelectedRoleId(String(nextRoleId));
    updateSelectedRoleQuery(nextRoleId);
  }

  function toggleMatrixCategory(category, checked) {
    const matchingPermissions = permissions.filter((permission) => category.modules.includes(permission.module)
      && (!matrixSearch || `${permission.permission_key} ${permission.module} ${permission.action} ${permission.description || ''}`
        .toLowerCase().includes(matrixSearch.trim().toLowerCase())));
    const keys = matchingPermissions.map((permission) => permission.permission_key);
    const editableKeys = keys.filter((key) => matrixAllowedKeys.includes(key) && !isProtectedPermission(key));
    setMatrixDraft((current) => {
      const next = new Set(current);
      editableKeys.forEach((key) => checked ? next.add(key) : next.delete(key));
      return [...next];
    });
  }

  function toggleMatrixPermission(permissionKey, checked) {
    if (!matrixAllowedKeys.includes(permissionKey) || isProtectedPermission(permissionKey)) return;
    setMatrixDraft((current) => checked
      ? [...new Set([...current, permissionKey])]
      : current.filter((key) => key !== permissionKey));
  }

  function resetMatrix() {
    setMatrixDraft(matrixOriginal);
  }

  async function saveMatrix() {
    if (!selectedMatrixRole || !matrixDirty || !canManagePermissions || isProtectedRole(selectedMatrixRole)) return;
    if (!window.confirm(`Save permission changes for ${selectedMatrixRole.name}?`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await apiClient.patch(`/admin/roles/${selectedMatrixRole.id}/permissions`, {
        permission_keys: matrixDraft,
      });
      const savedKeys = response.data.data.permission_keys || [];
      setMatrixOriginal(savedKeys);
      setMatrixDraft(savedKeys);
      setNotice(`Permissions for ${selectedMatrixRole.name} were saved.`);
      await loadSummary({ includeRoles: true, includePermissions: true });
    } catch (issue) {
      setError(errorMessage(issue, 'Permission changes could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  const knownPermissionModules = new Set(ROLE_CATEGORIES.flatMap((category) => category.modules));
  const otherPermissionModules = [...new Set(permissions
    .map((permission) => permission.module)
    .filter((module) => module && !knownPermissionModules.has(module)))];
  const roleCategories = otherPermissionModules.length
    ? [...ROLE_CATEGORIES, { label: 'Other Configured Permissions', modules: otherPermissionModules }]
    : ROLE_CATEGORIES;
  const searchTerm = matrixSearch.trim().toLowerCase();
  const searchedPermissions = permissions.filter((permission) => !searchTerm
    || `${permission.permission_key} ${permission.module} ${permission.action} ${permission.description || ''}`
      .toLowerCase().includes(searchTerm));
  const visibleRoleCategories = roleCategories.filter((category) => searchedPermissions
    .some((permission) => category.modules.includes(permission.module)));
  const assignedPermissionCount = matrixDraft.length;

  return (
    <div className="rm-page">
      <header className="page-heading rm-page-heading">
        <div><h2>Role &amp; Permission Management</h2><p className="muted">Manage system roles, permissions, and access control.</p></div>
      </header>
      {activeView !== 'access-control' && <div className="rm-tabs-scroll">
        <div className="rm-tabs" role="tablist" aria-label="Role management sections" onKeyDown={handleTabKeyDown}>
          {ROLE_MANAGEMENT_TABS.map((tab) => {
            const count = tab.count === 'roles' ? summaryRoleCount
              : tab.count === 'permissions' ? permissions.length
                : tab.count === 'groups' ? roleCategories.length
                  : Number(selectedRole?.user_count || 0);
            const countLoading = tab.count === 'roles' && (summaryLoading || !rolesSummaryLoaded)
              || tab.count === 'permissions' && (summaryLoading || !permissionsLoaded)
              || tab.count === 'assignedUsers' && (summaryLoading || !rolesSummaryLoaded);
            const isDisabled = tab.id === 'assign' && !canAssign;
            return <button key={tab.id} id={`role-tab-${tab.id}`} data-role-tab={tab.id} type="button"
              role="tab" aria-selected={activeTab === tab.id} aria-controls={`role-tab-panel-${tab.id}`}
              aria-disabled={isDisabled || undefined} tabIndex={activeTab === tab.id ? 0 : -1}
              disabled={isDisabled} onClick={() => navigateToTab(tab.id)}>
              <span>{tab.label}</span><span className="rm-tab-count">{countLoading ? '…' : count.toLocaleString()}</span>
            </button>;
          })}
        </div>
      </div>}
      {error && <div className="alert error" role="alert">{error}<button className="dismiss" type="button" onClick={() => setError('')}>Dismiss</button></div>}
      {notice && <div className="alert success" role="status">{notice}<button className="dismiss" type="button" onClick={() => setNotice('')}>Dismiss</button></div>}

      {activeTab === 'roles' && activeView !== 'access-control' && <div id="role-tab-panel-roles" role="tabpanel" aria-labelledby="role-tab-roles" tabIndex={0}>
        <section className="rm-stat-grid" aria-label="Role and permission summary">
          <article className="rm-stat-card purple"><span className="rm-stat-icon"><Shield size={22}/></span><div><span>Total Roles</span><strong>{summaryLoading || !rolesSummaryLoaded ? '—' : summaryRoleCount}</strong></div></article>
          <article className="rm-stat-card blue"><span className="rm-stat-icon"><KeyRound size={22}/></span><div><span>Total Permissions</span><strong>{summaryLoading || !permissionsLoaded ? '—' : permissions.length}</strong></div></article>
          <article className="rm-stat-card green"><span className="rm-stat-icon"><Users size={22}/></span><div><span>Assigned Users</span><strong>{summaryLoading || !rolesSummaryLoaded ? '—' : summaryRoles.reduce((total, role) => total + Number(role.user_count || 0), 0).toLocaleString()}</strong></div></article>
          <article className="rm-stat-card orange"><span className="rm-stat-icon"><ShieldCheck size={22}/></span><div><span>Active Roles</span><strong>{summaryLoading || !rolesSummaryLoaded ? '—' : summaryRoles.filter((role) => role.is_active).length}</strong></div></article>
        </section>

        <section className="rm-role-cards" aria-label="System roles">
          {summaryLoading ? <RoleManagementSkeleton label="Loading role records" lines={3}/>
            : summaryRoles.some((role) => ROLE_CARD_DETAILS[roleKind(role)])
              ? summaryRoles.filter((role) => ROLE_CARD_DETAILS[roleKind(role)]).map((role) => {
              const kind = roleKind(role);
              const details = ROLE_CARD_DETAILS[kind];
              const RoleIcon = details.icon;
              const protectedRole = isProtectedRole(role);
              return <article className={`panel rm-role-card ${kind}`} key={role.id}>
                <header><span className="rm-role-icon"><RoleIcon size={20}/></span><div><h3>{displayRoleName(role)}</h3><span className={`rm-role-badge ${kind}`}>{protectedRole ? 'Protected access' : details.badge}</span></div></header>
                <p>{role.description || details.description}</p>
                <div className="rm-role-metrics"><button type="button" onClick={() => navigateToTab('assign', role.id)} disabled={!canAssign || protectedRole} aria-label={`${Number(role.user_count || 0)} users assigned to ${role.name}`}><Users size={15}/><strong>{Number(role.user_count || 0).toLocaleString()}</strong><small>Users</small></button><button type="button" onClick={() => navigateToTab('permissions', role.id)}><KeyRound size={15}/><strong>{Number(role.permission_count || 0)}</strong><small>Permissions</small></button></div>
                <footer><button className="button" type="button" disabled={saving} onClick={() => navigateToTab('permissions', role.id)}><Eye size={14}/> View Permissions</button>
                  <button className="button secondary" type="button" disabled={saving || !canManagePermissions || protectedRole} title={protectedRole ? 'Administrator permissions are protected.' : undefined} onClick={() => navigateToTab('permissions', role.id)}><Pencil size={14}/> Edit Permissions</button></footer>
              </article>;
              })
              : <div className="panel rm-empty-state"><Shield size={24}/><strong>No standard roles available</strong><span>Review all configured roles in the directory below.</span></div>}
        </section>

        <section className="panel rm-directory rm-table-panel">
          <header className="rm-section-heading rm-list-heading"><div><h3>All Roles</h3><p>Search, review, and manage existing role records and assignments.</p></div>{canCreate && <button className="button" type="button" disabled={saving} onClick={() => openEditor()}><Plus size={14}/> New role</button>}</header>
          <div className="rm-table-toolbar">
            <form className="rm-search" onSubmit={searchRoles}><Search size={15}/><input aria-label="Search roles" placeholder="Search role name or description" value={query} onChange={(event) => setQuery(event.target.value)}/><button type="submit">Search</button></form>
            <label>Status<select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
            <label>Sort by<select value={sortBy} onChange={(event) => { setPage(1); setSortBy(event.target.value); }}><option value="name">Name</option><option value="users">Assigned users</option><option value="permissions">Permissions</option><option value="status">Status</option><option value="created_at">Created date</option></select></label>
            <button className="button secondary rm-sort-direction" type="button" onClick={() => setSortDirection((current) => current === 'asc' ? 'desc' : 'asc')}>{sortDirection === 'asc' ? 'Ascending' : 'Descending'}</button>
            <button className="button secondary rm-sort-direction" type="button" disabled={loading} onClick={() => loadRoles(page)}>Refresh</button>
          </div>
          {loading ? <RoleManagementSkeleton label="Loading roles" lines={5}/> : roles.length ? <div className="rm-table-wrap">
            <table className="rm-role-table">
              <thead><tr><th>Role</th><th>Description</th><th>Users</th><th>Permissions</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
              <tbody>{roles.map((role) => <tr key={role.id}>
                <td><strong>{displayRoleName(role)}</strong>{role.is_super_admin && <span className="rm-protected-tag"><Shield size={12}/> Super Admin</span>}</td>
                <td>{role.description || '—'}</td>
                <td><button className="rm-table-count-link" type="button" disabled={!canAssign || isProtectedRole(role)} onClick={() => navigateToTab('assign', role.id)}>{Number(role.user_count)}</button></td>
                <td><button className="rm-table-count-link" type="button" onClick={() => navigateToTab('permissions', role.id)}>{Number(role.permission_count)}</button></td>
                <td><span className={`rm-status ${role.is_active ? 'enabled' : 'disabled'}`}>{role.is_active ? 'Active' : 'Inactive'}</span></td>
                <td>{role.created_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(role.created_at)) : '—'}</td>
                <td><div className="rm-row-actions">
                  <button type="button" className="text-action" onClick={() => navigateToTab('permissions', role.id)}>View</button>
                  {canEdit && !isProtectedRole(role) && <button type="button" aria-label={`Edit ${role.name}`} onClick={() => openEditor(role)}><Pencil size={14}/></button>}
                  {canAssign && !isProtectedRole(role) && <button type="button" aria-label={`Assign users to ${role.name}`} onClick={() => navigateToTab('assign', role.id)}><UserPlus size={14}/></button>}
                  {canEdit && !isProtectedRole(role) && <button type="button" onClick={() => updateRoleStatus(role)}>{role.is_active ? 'Deactivate' : 'Activate'}</button>}
                  {canDelete && !isProtectedRole(role) && <button type="button" className="danger" aria-label={`Delete ${role.name}`} onClick={() => deleteRole(role)}><Trash2 size={14}/></button>}
                </div></td>
              </tr>)}</tbody>
            </table>
          </div> : <div className="rm-empty-state"><Shield size={24}/><strong>No roles found</strong><span>Adjust the filters to find a role.</span>{canCreate && <button className="button" type="button" onClick={() => openEditor()}><Plus size={14}/> Create role</button>}</div>}
          <footer className="rm-pagination"><span>{pagination.total} role records · Page {pagination.page || page} of {pageCount}</span><div><button type="button" aria-label="Previous role page" disabled={loading || page <= 1} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={16}/></button><button type="button" aria-label="Next role page" disabled={loading || page >= pageCount} onClick={() => setPage((current) => current + 1)}><ChevronRight size={16}/></button></div></footer>
        </section>
      </div>}

      {activeTab === 'permissions' && activeView !== 'access-control' && <section id="role-tab-panel-permissions" className="panel rm-matrix-panel" role="tabpanel" aria-labelledby="role-tab-permissions" tabIndex={0}>
        <header className="rm-section-heading rm-matrix-heading"><div><h3><KeyRound size={18}/> Role Permissions</h3><p>Choose a role and configure its supported permissions by group.</p></div>
          <label className="rm-matrix-role">Role<select aria-label="Role to configure" value={matrixRoleId} disabled={saving || matrixLoading} onChange={(event) => chooseMatrixRole(event.target.value)}>
            {summaryRoles.map((role) => <option value={role.id} key={role.id}>{displayRoleName(role)}</option>)}
          </select></label>
        </header>
        <div className="rm-matrix-tools">
          <label className="rm-search"><Search size={14}/><input aria-label="Search permissions" placeholder="Search permissions" value={matrixSearch} onChange={(event) => setMatrixSearch(event.target.value)}/></label>
          <span className="rm-assignment-summary">{assignedPermissionCount} of {permissions.length} assigned</span>
        </div>
        {matrixLoading || summaryLoading ? <RoleManagementSkeleton label="Loading role permissions" lines={6}/>
          : !selectedMatrixRole ? <div className="rm-empty-state"><Shield size={24}/><strong>No roles available</strong><span>There are no roles to configure.</span></div>
          : !searchedPermissions.length ? <div className="rm-empty-state"><KeyRound size={24}/><strong>No permissions match your search</strong><span>Try another permission name or action.</span></div>
            : <div className="rm-permission-edit-groups">{visibleRoleCategories.map((category) => {
              const rows = searchedPermissions.filter((permission) => category.modules.includes(permission.module));
              const categoryAssigned = rows.filter((permission) => matrixDraft.includes(permission.permission_key)).length;
              return <section className="rm-permission-edit-group" key={category.label}>
                <header><div><h4>{category.label}</h4><span>{categoryAssigned} of {rows.length} assigned</span></div>
                  <div><button type="button" disabled={!canManagePermissions || isProtectedRole(selectedMatrixRole) || saving} onClick={() => toggleMatrixCategory(category, true)}>Select all</button>
                    <button type="button" disabled={!canManagePermissions || isProtectedRole(selectedMatrixRole) || saving} onClick={() => toggleMatrixCategory(category, false)}>Clear all</button></div>
                </header>
                <div className="rm-permission-edit-list">{rows.map((permission) => {
                  const key = permission.permission_key;
                  const checked = matrixDraft.includes(key);
                  const disabled = !canManagePermissions || !selectedMatrixRole || isProtectedRole(selectedMatrixRole)
                    || !matrixAllowedKeys.includes(key) || isProtectedPermission(key) || saving;
                  return <label className={`rm-permission-edit-row ${disabled ? 'locked' : ''}`} key={key}>
                    <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => toggleMatrixPermission(key, event.target.checked)}/>
                    <span><strong>{permissionLabel(permission)}</strong><small>{permission.description || moduleLabel(permission.module)}</small></span>
                    <code>{key}</code>
                  </label>;
                })}</div>
              </section>;
            })}</div>}
        {selectedMatrixRole && isProtectedRole(selectedMatrixRole) && <p className="rm-protection-note"><LockKeyhole size={15}/> Administrator permissions are protected and cannot be changed here.</p>}
        {!canManagePermissions && <p className="rm-protection-note"><LockKeyhole size={15}/> You need the authorized role-management permission to edit this matrix.</p>}
        {matrixDirty && <footer className="rm-matrix-footer dirty">
          <button className="button secondary" type="button" disabled={saving} onClick={resetMatrix}>Cancel</button>
          <button className="button secondary" type="button" disabled={saving} onClick={resetMatrix}><RotateCcw size={14}/> Reset to Existing Configuration</button>
          <button className="button" type="button" disabled={saving || !canManagePermissions || isProtectedRole(selectedMatrixRole)} onClick={saveMatrix}><Save size={14}/>{saving ? 'Saving…' : 'Save Changes'}</button>
        </footer>}
      </section>}

      {activeTab === 'groups' && activeView !== 'access-control' && <section id="role-tab-panel-groups" className="rm-groups-grid" role="tabpanel" aria-labelledby="role-tab-groups" tabIndex={0}>
        {summaryLoading ? <RoleManagementSkeleton label="Loading permission groups" lines={5}/>
          : !permissions.length ? <div className="panel rm-empty-state"><KeyRound size={24}/><strong>No permission groups available</strong><span>No configured permissions were returned by the database.</span></div>
          : roleCategories.map((category) => {
            const rows = permissions.filter((permission) => category.modules.includes(permission.module));
            return <article className="panel rm-group-card" key={category.label}><header><h3>{category.label}</h3><span>{rows.length}</span></header>
              {rows.length ? <ul>{rows.map((permission) => <li key={permission.permission_key}><span>{permissionLabel(permission)}</span><code>{permission.permission_key}</code></li>)}</ul>
                : <p className="rm-empty">No configured permissions in the database.</p>}
            </article>;
          })}
      </section>}

      {activeTab === 'assign' && activeView !== 'access-control' && <section id="role-tab-panel-assign" className="panel rm-assignment-panel" role="tabpanel" aria-labelledby="role-tab-assign" tabIndex={0}>
        <header className="rm-section-heading"><div><h3><Users size={17}/> Assign Roles</h3><p>Changes to role assignments revoke existing sessions.</p></div></header>
        {!canAssign ? <p className="rm-empty" role="alert">You need user-management permission to view and change role assignments.</p>
          : summaryLoading ? <RoleManagementSkeleton label="Loading role assignments" lines={4}/>
            : !summaryRoles.some((role) => !isProtectedRole(role)) ? <div className="rm-empty-state"><Users size={24}/><strong>No assignable roles</strong><span>Create an eligible role before assigning users.</span></div>
            : <><div className="rm-assign-toolbar"><label className="rm-assign-select">Role<select value={selectedRoleId} onChange={(event) => { setSelectedRoleId(event.target.value); updateSelectedRoleQuery(event.target.value); }}>
          {summaryRoles.filter((role) => !isProtectedRole(role)).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}
        </select></label>
          {selectedRole && <button className="button" type="button" onClick={() => openAssignment(selectedRole)}><UserPlus size={15}/> Assign user</button>}
        </div>
        {selectedRole && <><div className="rm-assignment-summary"><strong>{selectedRole.name}</strong><span>{userPagination.total.toLocaleString()} assigned users</span></div>
          <form className="rm-member-search" onSubmit={searchMembers}><label className="rm-search"><Search size={14}/><input aria-label="Search assigned users" placeholder="Search assigned users" value={usersSearch} onChange={(event) => setUsersSearch(event.target.value)}/></label><button className="button secondary" type="submit">Search</button></form>
          {usersLoading ? <div className="rm-loading"><span className="spinner"/>Loading assigned users…</div> : roleUsers.length ? <div className="rm-members">{roleUsers.map((member) => <article key={member.id}><div className="rm-avatar">{String(member.full_name || '?').slice(0, 1).toUpperCase()}</div><div className="rm-member-info"><strong>{member.full_name}</strong><span>{member.email}</span></div><span className={`pill ${member.status}`}>{member.status}</span><small>{member.created_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(member.created_at)) : '—'}</small>{canAssign && <button className="text-action danger" type="button" disabled={saving} onClick={() => removeUser(selectedRole, member)}>Remove</button>}</article>)}</div> : <p className="rm-empty">No users are assigned to this role.</p>}
          {userPagination.total > PAGE_SIZE && <footer className="rm-pagination"><span>Page {userPagination.page} of {userPageCount}</span><div><button type="button" aria-label="Previous member page" disabled={usersLoading || userPagination.page <= 1} onClick={() => loadRoleUsers(selectedRole.id, userPagination.page - 1, usersSearch.trim())}><ChevronLeft size={16}/></button><button type="button" aria-label="Next member page" disabled={usersLoading || userPagination.page >= userPageCount} onClick={() => loadRoleUsers(selectedRole.id, userPagination.page + 1, usersSearch.trim())}><ChevronRight size={16}/></button></div></footer>}
        </>}
        </>}
      </section>}

      {activeView === 'access-control' && <section className="panel rm-access-panel">
        <header className="rm-section-heading"><div><h3><LockKeyhole size={17}/> Access Control</h3><p>Role membership and permission checks are enforced by the authenticated API.</p></div></header>
        {summaryLoading ? <div className="rm-loading"><span className="spinner"/>Loading access records…</div> : <div className="rm-access-list">
          {summaryRoles.filter((role) => ROLE_CARD_DETAILS[roleKind(role)]).map((role) => <article key={role.id}>
            <span className={`rm-access-icon ${roleKind(role)}`}><ShieldCheck size={17}/></span><div><strong>{displayRoleName(role)}</strong><small>{isProtectedRole(role) ? 'Protected administrator role · permission changes are blocked' : `${Number(role.permission_count || 0)} configured permissions`}</small></div>
            <span className={`rm-status ${role.is_active ? 'enabled' : 'disabled'}`}>{role.is_active ? 'Active' : 'Inactive'}</span>
          </article>)}
        </div>}
        <p className="rm-protection-note"><Activity size={15}/> Role and permission changes are audited; backend authorization remains authoritative for every API request.</p>
      </section>}

      {editor && <RoleEditor role={editor.id ? editor : null} permissions={editorPermissions} allowedKeys={editorAllowedKeys} initialKeys={editorInitialKeys} busy={saving} onClose={() => setEditor(null)} onSave={saveRole}/>}
      {assignmentRole && <div className="rm-overlay" onMouseDown={(event) => event.target === event.currentTarget && !saving && setAssignmentRole(null)}><section className="rm-assign-modal" role="dialog" aria-modal="true" aria-labelledby="rm-assign-title"><header className="rm-editor-head"><div><p className="eyebrow">ROLE ASSIGNMENT</p><h2 id="rm-assign-title">Assign user to {assignmentRole.name}</h2></div><button className="icon-button" type="button" aria-label="Close dialog" disabled={saving} onClick={() => setAssignmentRole(null)}><X size={18}/></button></header><form onSubmit={assignUser}><label className="rm-assign-select">User account<select required value={selectedUserId} onChange={(event) => setSelectedUserId(event.target.value)}><option value="">Choose a user</option>{userCandidates.filter((candidate) => !candidate.roles?.split(', ').includes(assignmentRole.name)).map((candidate) => <option value={candidate.id} key={candidate.id}>{candidate.full_name} · {candidate.email} {candidate.roles ? `(currently ${candidate.roles})` : '(unassigned)'}</option>)}</select></label><p className="muted">Assigning this role replaces the user’s existing role and revokes their current sessions.</p><footer className="rm-editor-foot"><button type="button" className="button secondary" disabled={saving} onClick={() => setAssignmentRole(null)}>Cancel</button><button type="submit" className="button" disabled={saving || !selectedUserId}>{saving ? 'Assigning…' : 'Assign role'}</button></footer></form></section></div>}
    </div>
  );
}
