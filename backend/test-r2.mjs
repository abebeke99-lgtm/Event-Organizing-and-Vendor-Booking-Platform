import { getR2Configuration } from './src/lib/r2Storage.js';

try {
  const config = getR2Configuration(process.env);
  console.log('R2 Configuration:', config);
} catch (e) {
  console.error('R2 Configuration Error:', e.message);
}