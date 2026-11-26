// Simple test runner
const { execSync } = require('child_process');
try {
  const output = execSync('npm test --workspace=backend', { cwd: 'C:\\Users\\user\\Videos\\EventHub_Project\\Event-Organizing-and-Vendor-Booking-Platform\\backend', timeout: 300000 });
  console.log('OUTPUT:', output.toString().substring(0, 3000));
} catch (e) {
  console.log('ERROR:', e.message);
  console.log('STDOUT:', e.stdout ? e.stdout.toString().substring(0, 3000) : 'none');
  console.log('STDERR:', e.stderr ? e.stderr.toString().substring(0, 3000) : 'none');
}