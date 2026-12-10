import { execSync } from 'child_process';
try {
  const result = execSync('npx playwright test --grep "dashboard keeps" --reporter=list', {
    cwd: 'C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend',
    stdio: 'pipe',
    shell: true,
    encoding: 'utf8',
    timeout: 30000
  });
  console.log('STDOUT:', result.stdout);
  console.log('STDERR:', result.stderr);
  console.log('Exit code:', result.status);
} catch (e) {
  console.log('STDOUT:', e.stdout);
  console.log('STDERR:', e.stderr);
  console.log('Exit code:', e.status);
}