const axios = require('axios');

async function testEndpoints() {
  const base = 'http://127.0.0.1:4000/api';
  const endpoints = [
    { name: 'auth/me', path: '/auth/me', auth: false },
    { name: 'platform/me', path: '/platform/me', auth: true },
    { name: 'contact', path: '/contact', auth: false },
    { name: 'hero-slides', path: '/hero-slides', auth: false },
    { name: 'public/posts', path: '/public/posts?page=1&limit=9', auth: false },
    { name: 'platform/availability', path: '/platform/availability', auth: false },
  ];
  
  for (const ep of endpoints) {
    try {
      const url = base + ep.path;
      const result = await axios.get(url);
      const hasUser = result.data.user ? 'has user' : 'no user';
      const hasData = result.data.data ? 'has data' : 'no data';
      console.log('GET ' + ep.path.padEnd(30) + ' => ' + result.status + ' ' + hasUser + ' ' + hasData);
    } catch (e) {
      console.log('GET ' + ep.path.padEnd(30) + ' => ERROR: ' + (e.response ? e.response.status + ' ' + e.response.data : e.message));
    }
  }
}

testEndpoints();