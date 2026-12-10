import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

# Check that no custom Modal tags remain
remaining = re.findall(r'<[/?]?Modal[^>]*>', content)
ui_modal = [m for m in remaining if 'UIModal' in m]
custom_modal = [m for m in remaining if 'UIModal' not in m]
print(f'UIModal tags: {len(ui_modal)}')
print(f'Custom Modal tags remaining: {len(custom_modal)}')
if custom_modal:
    for m in custom_modal[:5]:
        print(f'  {m[:80]}')
else:
    print('All Modals have been replaced with UIModal!')