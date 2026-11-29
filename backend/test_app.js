import('./src/app.js').then(async mod => {
  const { createApp } = mod;
  console.log('App module loaded');
})
.catch(e => console.error('Error loading app:', e.message));