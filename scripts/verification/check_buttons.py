import re

# Check button/close/save functionality in AdminBookingManagement.jsx
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

print("=== AdminBookingManagement.jsx Button/Close/Save ===")
# Look for button elements
buttons = re.findall(r'<button[^>]*>', content)
print(f'  Total button elements: {len(buttons)}')

# Look for Cancel/Keep/Save buttons
for pattern in ['Cancel', 'Keep booking', 'Reschedule booking', 'Confirm action', 'Saving']:
    count = len(re.findall(pattern, content))
    print(f'  "{pattern}": {count} occurrences')

# Look for onClick handlers
onclick = re.findall(r'onClick=[^>]*', content)
print(f'  onClick handlers: {len(onclick)}')

print()

# Check AdminNotifications.jsx
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

print("=== AdminNotifications.jsx Button/Close/Save ===")
buttons = re.findall(r'<button[^>]*>', content)
print(f'  Total button elements: {len(buttons)}')

for pattern in ['Cancel', 'Save Changes', 'Create Notification', 'Archiving', 'Archiving']:
    count = len(re.findall(pattern, content))
    print(f'  "{pattern}": {count} occurrences')

onclick = re.findall(r'onClick=[^>]*', content)
print(f'  onClick handlers: {len(onclick)}')

print()

# Check AdminEventManagement.jsx
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

print("=== AdminEventManagement.jsx Button/Close/Save ===")
buttons = re.findall(r'<button[^>]*>', content)
print(f'  Total button elements: {len(buttons)}')

for pattern in ['Cancel', 'Save event', 'Save category', 'Delete category', 'Deleting', 'Confirm']:
    count = len(re.findall(pattern, content))
    print(f'  "{pattern}": {count} occurrences')

onclick = re.findall(r'onClick=[^>]*', content)
print(f'  onClick handlers: {len(onclick)}')