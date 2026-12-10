import { execSync } from 'child_process';
try {
  const result = execSync('npx playwright test --help 2>&1', {
    cwd: 'C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend',
    stdio: 'pipe',
    shell: true,
    encoding: 'utf8'
  });
  console.log(result);
} catch (e) {
  console.log(e.stdout || e.message);
}