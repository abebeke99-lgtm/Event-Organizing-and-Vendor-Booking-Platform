export function mainRoleForRole(role) {
  const normalizedRole = String(role || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (['admin', 'administrator', 'super administrator', 'super admin'].includes(normalizedRole)) return 'admin';
  if (['organizer', 'event organizer', 'vendor', 'provider'].includes(normalizedRole)) return 'provider';
  if (['customer', 'visitor', 'guest'].includes(normalizedRole)) return 'customer';
  return null;
}

function mainRoleForUser(user) {
  if (user?.isAdministrator === true) return 'admin';
  const role = mainRoleForRole(user?.role);
  return role === 'admin' ? null : role;
}

export async function authenticateAdministrator(request, email, password, rememberMe = false) {
  const loginResponse = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase(), password, rememberMe }),
  });
  const loginUser = loginResponse?.user ?? loginResponse?.data?.user;
  if (!loginUser || loginUser.id == null || typeof loginUser.email !== 'string'
    || loginUser.isAdministrator !== true) {
    if (loginUser) await request('/auth/logout', { method: 'POST' });
    throw new Error('The server did not confirm an active administrator account.');
  }

  let sessionResponse;
  try {
    sessionResponse = await request('/auth/me');
  } catch (sessionError) {
    try {
      await request('/auth/logout', { method: 'POST' });
    } catch (logoutError) {
      throw new AggregateError(
        [sessionError, logoutError],
        'The administrator session could not be verified or terminated.',
      );
    }
    throw sessionError;
  }
  const sessionUser = sessionResponse?.user ?? sessionResponse?.data?.user;
  const roles = typeof sessionUser?.roles === 'string'
    ? sessionUser.roles.split(',').map((role) => role.trim())
    : sessionUser?.roles;
  if (!sessionUser
    || String(sessionUser.id) !== String(loginUser.id)
    || typeof sessionUser.email !== 'string'
    || sessionUser.email.toLowerCase() !== loginUser.email.toLowerCase()
    || sessionUser.isAdministrator !== true
    || sessionUser.status !== 'active'
    || !Array.isArray(roles)) {
    await request('/auth/logout', { method: 'POST' });
    throw new Error('The administrator session could not be verified.');
  }
  return sessionUser;
}

export async function authenticatePlatformUser(request, email, password, rememberMe = false) {
  const response = await request('/platform/login', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase(), password, rememberMe }),
  });
  const user = response?.user ?? response?.data?.user;
  const loginRole = mainRoleForUser(user);
  if (!user || user.id == null || !loginRole) {
    if (user) await request('/platform/logout', { method: 'POST' });
    throw new Error('The server did not confirm a valid account and role.');
  }

  let sessionResponse;
  try {
    sessionResponse = await request('/platform/me');
  } catch (sessionError) {
    try {
      await request('/platform/logout', { method: 'POST' });
    } catch (logoutError) {
      throw new AggregateError(
        [sessionError, logoutError],
        'The platform session could not be verified or terminated.',
      );
    }
    throw sessionError;
  }

  const sessionUser = sessionResponse?.data?.user ?? sessionResponse?.user;
  const sessionRole = mainRoleForUser(sessionUser);
  if (!sessionUser
    || String(sessionUser.id) !== String(user.id)
    || sessionRole !== loginRole
    || sessionUser.isAdministrator !== (user.isAdministrator === true)
    || (typeof user.email === 'string'
      && typeof sessionUser.email === 'string'
      && sessionUser.email.toLowerCase() !== user.email.toLowerCase())) {
    await request('/platform/logout', { method: 'POST' });
    throw new Error('The platform session could not be verified.');
  }

  return { ...sessionUser, role: sessionRole };
}

export function dashboardPathForRole(role) {
  const paths = {
    admin: '/admin/dashboard',
    provider: '/provider/dashboard',
    customer: '/customer/dashboard',
  };
  return paths[mainRoleForRole(role)] || '/login';
}

export function postLoginRedirectForRole(role, continuation) {
  const dashboardPath = dashboardPathForRole(role);
  if (mainRoleForRole(role) === 'customer') return dashboardPath;
  return continuation || dashboardPath;
}

export function getAdministratorRouteRedirect(path, user) {
  const route = String(path || '').split('?')[0];
  if (route === '/admin/login') return user?.isAdministrator === true ? '/admin/dashboard' : null;
  if (!route.startsWith('/admin') || user?.isAdministrator === true) return null;
  return user ? null : '/admin/login';
}

export function getAdministratorSessionExpiredRedirect(path) {
  return String(path || '').split('?')[0].startsWith('/admin')
    ? '/admin/login?sessionExpired=1'
    : null;
}
