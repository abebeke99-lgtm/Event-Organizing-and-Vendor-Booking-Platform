import { execSync } from 'child_process';
try {
  const result = execSync('npm test 2>&1', {
    cwd: 'C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\backend',
    stdio: 'pipe',
    shell: true,
    encoding: 'utf8',
    timeout: 120000
  });
  console.log('Output:', result.stdout ? result.stdout.substring(0, 2000) : 'none');
  console.log('Exit code:', result.status);
} catch (e) {
  console.log('Output:', e.stdout ? e.stdout.substring(0, 2000) : 'none');
  console.log('Exit code:', e.status);
}