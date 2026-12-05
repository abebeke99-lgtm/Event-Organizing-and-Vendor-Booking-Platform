export function mainRoleForRole(role) {
  const normalizedRole = String(role || '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (['admin', 'administrator', 'super administrator', 'super admin'].includes(normalizedRole)) return 'admin';
  if (['organizer', 'event organizer', 'vendor', 'provider'].includes(normalizedRole)) return 'provider';
  if (['customer', 'visitor', 'guest'].includes(normalizedRole)) return 'customer';
  return null;
}

export async function authenticateAdministrator(request, email, password, rememberMe = false) {
  const loginResponse = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim().toLowerCase(), password, rememberMe }),
  });
  const loginUser = loginResponse?.user ?? loginResponse?.data?.user;
  const loginRole = mainRoleForRole(loginUser?.role);
  if (!loginUser || loginUser.id == null || typeof loginUser.email !== 'string'
    || loginRole !== 'admin') {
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
  const sessionRole = mainRoleForRole(sessionUser?.role);
  if (!sessionUser
    || String(sessionUser.id) !== String(loginUser.id)
    || typeof sessionUser.email !== 'string'
    || sessionUser.email.toLowerCase() !== loginUser.email.toLowerCase()
    || sessionRole !== 'admin'
    || sessionUser.status !== 'active'
    || !Array.isArray(roles)
    || !roles.some((role) => mainRoleForRole(role) === 'admin')) {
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
  const loginRole = mainRoleForRole(user?.role);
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
  const sessionRole = mainRoleForRole(sessionUser?.role);
  if (!sessionUser
    || String(sessionUser.id) !== String(user.id)
    || sessionRole !== loginRole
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
  const role = String(user?.role || '').toLowerCase();
  if (route === '/admin/login') return mainRoleForRole(role) === 'admin' ? '/admin/dashboard' : null;
  if (!route.startsWith('/admin') || mainRoleForRole(role) === 'admin') return null;
  return user ? null : '/admin/login';
}

export function getAdministratorSessionExpiredRedirect(path) {
  return String(path || '').split('?')[0].startsWith('/admin')
    ? '/admin/login?sessionExpired=1'
    : null;
}
