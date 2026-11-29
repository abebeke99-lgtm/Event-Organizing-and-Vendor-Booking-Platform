import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Pencil, Plus, Search, Shield, Trash2, UserPlus, Users, X } from 'lucide-react';
import apiClient from './api/axios.js';
import './adminRoleManagement.css';

const PAGE_SIZE = 10;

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
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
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
    result[permission.module] ||= [];
    result[permission.module].push(permission);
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
                      <span><strong>{permissionLabel(permission)}</strong><small>{permission.permission_key}</small></span>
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

export default function AdminRoleManagement({ user }) {
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [roleUsers, setRoleUsers] = useState([]);
  const [rolePermissionView, setRolePermissionView] = useState([]);
  const [rolePermissionsLoading, setRolePermissionsLoading] = useState(false);
  const [userCandidates, setUserCandidates] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, total: 0 });
  const [userPagination, setUserPagination] = useState({ page: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sortBy, setSortBy] = useState('name');
  const [sortDirection, setSortDirection] = useState('asc');
  const [selectedRoleId, setSelectedRoleId] = useState('');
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

  const selectedRole = roles.find((role) => String(role.id) === String(selectedRoleId)) || null;
  const pageCount = Math.max(1, Math.ceil(pagination.total / PAGE_SIZE));
  const userPageCount = Math.max(1, Math.ceil(userPagination.total / PAGE_SIZE));
  const canCreate = can(user, 'roles.create');
  const canEdit = can(user, 'roles.edit');
  const canManagePermissions = can(user, 'roles.manage');
  const canDelete = can(user, 'roles.delete');
  const canAssign = can(user, 'users.manage');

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
    loadRoles(page);
  }, [loadRoles, page]);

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
    if (selectedRoleId) loadRoleUsers(selectedRoleId);
  }, [loadRoleUsers, selectedRoleId]);

  useEffect(() => {
    if (!selectedRoleId) {
      setRolePermissionView([]);
      return;
    }
    let active = true;
    setRolePermissionsLoading(true);
    apiClient.get(`/admin/roles/${selectedRoleId}/permissions`)
      .then((response) => {
        if (active) setRolePermissionView(response.data.data.permission_keys);
      })
      .catch((issue) => {
        if (active) setError(errorMessage(issue, 'Unable to load role permissions.'));
      })
      .finally(() => {
        if (active) setRolePermissionsLoading(false);
      });
    return () => { active = false; };
  }, [selectedRoleId]);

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
      if (editor?.id) setRolePermissionView(values.permission_keys);
      setEditor(null);
      await loadRoles(page);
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
      await loadRoles(page);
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
      await loadRoles(page);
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
      const [candidateResponse] = await Promise.all([
        apiClient.get('/admin/roles/assignable-users', { params: { page: 1, pageSize: 100 } }),
        loadRoleUsers(role.id),
      ]);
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
    setSaving(true);
    setError('');
    try {
      await apiClient.post(`/admin/roles/${assignmentRole.id}/users`, { user_id: Number(selectedUserId) });
      setNotice(`User assigned to ${assignmentRole.name}.`);
      setAssignmentRole(null);
      await Promise.all([loadRoles(page), loadRoleUsers(assignmentRole.id)]);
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
      await Promise.all([loadRoles(page), loadRoleUsers(role.id, userPagination.page)]);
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

  return (
    <div className="rm-page">
      <header className="page-heading rm-page-heading">
        <div><p className="eyebrow">ACCESS CONTROL</p><h2>Role &amp; Permission Management</h2><p className="muted">Manage administrator roles, permissions, and user assignments.</p></div>
        {canCreate && <button className="button" type="button" disabled={saving} onClick={() => openEditor()}><Plus size={16}/> Create role</button>}
      </header>
      {error && <div className="alert error" role="alert">{error}<button className="dismiss" type="button" onClick={() => setError('')}>Dismiss</button></div>}
      {notice && <div className="alert success" role="status">{notice}<button className="dismiss" type="button" onClick={() => setNotice('')}>Dismiss</button></div>}

      <section className="panel rm-table-panel">
        <div className="rm-table-toolbar">
          <form className="rm-search" onSubmit={searchRoles}><Search size={15}/><input aria-label="Search roles" placeholder="Search role name or description" value={query} onChange={(event) => setQuery(event.target.value)}/><button type="submit">Search</button></form>
          <label>Status<select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }}><option value="">All statuses</option><option value="active">Active</option><option value="inactive">Inactive</option></select></label>
          <label>Sort by<select value={sortBy} onChange={(event) => { setPage(1); setSortBy(event.target.value); }}><option value="name">Name</option><option value="users">Assigned users</option><option value="permissions">Permissions</option><option value="status">Status</option><option value="created_at">Created date</option></select></label>
          <button className="button secondary rm-sort-direction" type="button" onClick={() => setSortDirection((current) => current === 'asc' ? 'desc' : 'asc')}>{sortDirection === 'asc' ? 'Ascending' : 'Descending'}</button>
          <button className="button secondary rm-sort-direction" type="button" disabled={loading} onClick={() => loadRoles(page)}>Refresh</button>
        </div>
        {loading ? <div className="rm-loading"><span className="spinner"/>Loading roles…</div> : roles.length ? <div className="rm-table-wrap">
          <table className="rm-role-table">
            <thead><tr><th>Role</th><th>Description</th><th>Users</th><th>Permissions</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead>
            <tbody>{roles.map((role) => <tr key={role.id} className={String(role.id) === String(selectedRoleId) ? 'selected' : ''} onClick={() => setSelectedRoleId(String(role.id))}>
              <td><strong>{role.name}</strong>{role.is_super_admin && <span className="rm-protected-tag"><Shield size={12}/> Super Admin</span>}</td>
              <td>{role.description || '—'}</td>
              <td>{Number(role.user_count)}</td>
              <td>{Number(role.permission_count)}</td>
              <td><span className={`rm-status ${role.is_active ? 'enabled' : 'disabled'}`}>{role.is_active ? 'Active' : 'Inactive'}</span></td>
              <td>{role.created_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(role.created_at)) : '—'}</td>
              <td><div className="rm-row-actions" onClick={(event) => event.stopPropagation()}>
                <button type="button" className="text-action" onClick={() => setSelectedRoleId(String(role.id))}>View</button>
                {canEdit && !role.is_super_admin && <button type="button" aria-label={`Edit ${role.name}`} onClick={() => openEditor(role)}><Pencil size={14}/></button>}
                {canEdit && canManagePermissions && !role.is_super_admin && <button type="button" onClick={() => openEditor(role)}>Assign permissions</button>}
                {canAssign && !role.is_super_admin && <button type="button" aria-label={`Assign users to ${role.name}`} onClick={() => openAssignment(role)}><UserPlus size={14}/></button>}
                {canEdit && !role.is_super_admin && <button type="button" onClick={() => updateRoleStatus(role)}>{role.is_active ? 'Deactivate' : 'Activate'}</button>}
                {canDelete && !role.is_super_admin && <button type="button" className="danger" aria-label={`Delete ${role.name}`} onClick={() => deleteRole(role)}><Trash2 size={14}/></button>}
              </div></td>
            </tr>)}</tbody>
          </table>
        </div> : <div className="rm-empty-state"><Shield size={24}/><strong>No roles found</strong><span>Adjust the filters or create a new role.</span></div>}
        <footer className="rm-pagination"><span>{pagination.total} role records · Page {pagination.page || page} of {pageCount}</span><div><button type="button" aria-label="Previous role page" disabled={loading || page <= 1} onClick={() => setPage((current) => current - 1)}><ChevronLeft size={16}/></button><button type="button" aria-label="Next role page" disabled={loading || page >= pageCount} onClick={() => setPage((current) => current + 1)}><ChevronRight size={16}/></button></div></footer>
      </section>

      {selectedRole && <section className="panel rm-role-detail">
        <header className="rm-section-heading"><div><h3>{selectedRole.name} permissions</h3><p>{selectedRole.description || 'No description provided.'}</p></div><span className="rm-count">{rolePermissionView.length} assigned</span></header>
        {rolePermissionsLoading ? <div className="rm-loading"><span className="spinner"/>Loading permissions…</div> : rolePermissionView.length
          ? <div className="rm-permission-chips">{rolePermissionView.map((permission) => <code key={permission}>{permission}</code>)}</div>
          : <p className="rm-empty">No permissions are assigned to this role.</p>}
      </section>}

      {selectedRole && <section className="panel rm-users-panel">
        <header className="rm-section-heading"><div><h3><Users size={17}/> Users assigned to {selectedRole.name}</h3><p>Changes to role assignments revoke existing sessions.</p></div><span className="rm-count">{userPagination.total} users</span></header>
        {canAssign && !selectedRole.is_super_admin && <button className="button secondary rm-add-user" type="button" onClick={() => openAssignment(selectedRole)}><UserPlus size={15}/> Assign user</button>}
        <form className="rm-member-search" onSubmit={searchMembers}><label className="rm-search"><Search size={14}/><input aria-label="Search assigned users" placeholder="Search assigned users" value={usersSearch} onChange={(event) => setUsersSearch(event.target.value)}/></label><button className="button secondary" type="submit">Search</button></form>
        {usersLoading ? <div className="rm-loading"><span className="spinner"/>Loading assigned users…</div> : roleUsers.length ? <div className="rm-members">{roleUsers.map((member) => <article key={member.id}><div className="rm-avatar">{String(member.full_name || '?').slice(0, 1).toUpperCase()}</div><div className="rm-member-info"><strong>{member.full_name}</strong><span>{member.email}</span></div><span className={`pill ${member.status}`}>{member.status}</span><small>{member.created_at ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(member.created_at)) : '—'}</small>{canAssign && !selectedRole.is_super_admin && <button className="text-action danger" type="button" disabled={saving} onClick={() => removeUser(selectedRole, member)}>Remove</button>}</article>)}</div> : <p className="rm-empty">No users are assigned to this role.</p>}
        {userPagination.total > PAGE_SIZE && <footer className="rm-pagination"><span>Page {userPagination.page} of {userPageCount}</span><div><button type="button" aria-label="Previous member page" disabled={usersLoading || userPagination.page <= 1} onClick={() => loadRoleUsers(selectedRole.id, userPagination.page - 1, usersSearch.trim())}><ChevronLeft size={16}/></button><button type="button" aria-label="Next member page" disabled={usersLoading || userPagination.page >= userPageCount} onClick={() => loadRoleUsers(selectedRole.id, userPagination.page + 1, usersSearch.trim())}><ChevronRight size={16}/></button></div></footer>}
      </section>}

      {editor && <RoleEditor role={editor.id ? editor : null} permissions={editorPermissions} allowedKeys={editorAllowedKeys} initialKeys={editorInitialKeys} busy={saving} onClose={() => setEditor(null)} onSave={saveRole}/>}
      {assignmentRole && <div className="rm-overlay" onMouseDown={(event) => event.target === event.currentTarget && !saving && setAssignmentRole(null)}><section className="rm-assign-modal" role="dialog" aria-modal="true" aria-labelledby="rm-assign-title"><header className="rm-editor-head"><div><p className="eyebrow">ROLE ASSIGNMENT</p><h2 id="rm-assign-title">Assign user to {assignmentRole.name}</h2></div><button className="icon-button" type="button" aria-label="Close dialog" disabled={saving} onClick={() => setAssignmentRole(null)}><X size={18}/></button></header><form onSubmit={assignUser}><label className="rm-assign-select">User account<select required value={selectedUserId} onChange={(event) => setSelectedUserId(event.target.value)}><option value="">Choose a user</option>{userCandidates.filter((candidate) => !candidate.roles?.split(', ').includes(assignmentRole.name)).map((candidate) => <option value={candidate.id} key={candidate.id}>{candidate.full_name} · {candidate.email} {candidate.roles ? `(currently ${candidate.roles})` : '(unassigned)'}</option>)}</select></label><p className="muted">Assigning this role replaces the user’s existing role and revokes their current sessions.</p><footer className="rm-editor-foot"><button type="button" className="button secondary" disabled={saving} onClick={() => setAssignmentRole(null)}>Cancel</button><button type="submit" className="button" disabled={saving || !selectedUserId}>{saving ? 'Assigning…' : 'Assign role'}</button></footer></form></section></div>}
    </div>
  );
}
