import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Find custom Modal (without UIModal)
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'Modal' in line and 'UIModal' not in line:
        print(f'Line {i}: {line[:150]}')
        print()