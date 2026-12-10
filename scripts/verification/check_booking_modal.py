import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Check for UIModal usage
ui_modal_count = len(re.findall(r'<UIModal', content))
modal_count = len(re.findall(r'<(?!UIModal)Modal[^>]*>', content))
print(f'<UIModal count: {ui_modal_count}')
print(f'Custom Modal (without UIModal) count: {modal_count}')

# Check for form state reset when modal closes
set_modal_null = len(re.findall(r'setModal\(null\)', content))
print(f'setModal(null) count: {set_modal_null}')

# Look for form reset on close
print('Sample lines with setModal:')
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'setModal' in line:
        print(f'  Line {i}: {line[:100]}')