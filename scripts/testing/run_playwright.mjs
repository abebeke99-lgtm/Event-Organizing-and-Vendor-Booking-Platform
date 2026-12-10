import { execSync } from 'child_process';
const result = execSync('npx playwright test --grep "Provider authenticates" --reporter=list', {
  cwd: 'C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend',
  stdio: 'inherit',
  shell: true
});
process.exit(result.status || 0);