import '../../backend/src/lib/environment.js';

if (process.env.NODE_ENV === 'production') {
  await import('../../backend/src/server.js');
} else {
  await import('./dev-neon.js');
}
