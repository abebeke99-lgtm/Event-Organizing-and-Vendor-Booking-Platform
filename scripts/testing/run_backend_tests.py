import subprocess
import sys

result = subprocess.run(
    [sys.executable, '-m', 'pytest', '--workspace', 'backend', 'test'],
    cwd='C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform',
    capture_output=True,
    text=True,
    timeout=120000
)
print('STDOUT:')
print(result.stdout[:5000] if result.stdout else 'No stdout')
print('STDERR:')
print(result.stderr[:2000] if result.stderr else 'No stderr')
print('Return code:', result.returncode)