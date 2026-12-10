import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 1,
  duration: '30s',
};

export function run() {
  // Provider login
  const params = {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'provider-test.eventhub.test',
      password: 'ProviderPass12345678',
    }),
  };
  
  const loginRes = http.post('http://127.0.0.1:4000/api/platform/login', params);
  check(loginRes, {
    'login status is 200': (r) => r.status === 200,
    'user role is provider': (r) => {
      const body = r.json();
      return body.data?.user?.role === 'provider';
    },
  });
  
  sleep(1);
  
  // Check session
  const sessionRes = http.get('http://127.0.0.1:4000/api/platform/me', {
    headers: { Cookie: `platform_session=${loginRes.cookies().platform_session}` },
  });
  check(sessionRes, {
    'session status is 200': (r) => r.status === 200,
    'session user role is provider': (r) => {
      const body = r.json();
      return body.data?.user?.role === 'provider';
    },
  });
  
  sleep(1);
  
  // Provider dashboard - events
  const eventsRes = http.get('http://127.0.0.1:4000/api/platform/events/mine', {
    headers: { Cookie: `platform_session=${loginRes.cookies().platform_session}` },
  });
  check(eventsRes, {
    'events status is 200': (r) => eventsRes.status === 200,
  });
  
  sleep(1);
  
  // Logout
  const logoutRes = http.post('http://127.0.0.1:4000/api/platform/logout', null, {
    headers: { Cookie: `platform_session=${loginRes.cookies().platform_session}` },
  });
  check(logoutRes, {
    'logout status is 204': (r) => logoutRes.status === 204,
  });
  
  // Verify session invalidated
  const verifyRes = http.get('http://127.0.0.1:4000/api/platform/me', {
    headers: { Cookie: `platform_session=${loginRes.cookies().platform_session}` },
  });
  check(verifyRes, {
    'session invalidated': (r) => verifyRes.status === 401,
  });
}