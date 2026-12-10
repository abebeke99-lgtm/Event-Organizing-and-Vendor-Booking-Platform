import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

# Check for UIModal usage
ui_modal_count = content.count('<UIModal')
print(f'<UIModal count: {ui_modal_count}')

# Check for custom Modal usage (without UIModal)
modal_without_ui = re.findall(r'<(?!UIModal)Modal[^>]*>', content)
print(f'Custom Modal (without UIModal) count: {len(modal_without_ui)}')

# Show a sample of the file around Modal areas
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'UIModal' in line or ('Modal' in line and 'UIModal' not in line):
        print(f'Line {i}: {line[:100]}')