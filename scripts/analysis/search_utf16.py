with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()
import re
# Find Modal references
matches = re.findall(r'Modal', content)
print(f'Found {len(matches)} Modal references (utf-16 encoded)')

# Show lines containing Modal
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'Modal' in line:
        print(f'Line {i}: {line[:150]}')