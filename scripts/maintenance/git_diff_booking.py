import subprocess
result = subprocess.run(
    ['git', 'diff', 'frontend/src/AdminBookingManagement.jsx'],
    cwd=r'C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform',
    capture_output=True,
    text=True
)
print('STDOUT:')
print(result.stdout[:3000] if result.stdout else 'No stdout')
print('STDERR:')
print(result.stderr[:2000] if result.stderr else 'No stderr')
print('Return code:', result.returncode)