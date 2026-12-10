import sys
import re

results = []

# Check AdminBookingManagement.jsx (UTF-8)
try:
    with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'r', encoding='utf-8') as f:
        content = f.read()
    ui_modal = len(re.findall(r'<UIModal', content))
    custom_modal = len(re.findall(r'<(?!UIModal)Modal[^>]*>', content))
    results.append(f"AdminBookingManagement.jsx: UIModal={ui_modal}, CustomModal={custom_modal}")
except Exception as e:
    results.append(f"AdminBookingManagement.jsx: ERROR - {e}")

# Check AdminNotifications.jsx (UTF-8)
try:
    with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
        content = f.read()
    ui_modal = len(re.findall(r'<UIModal', content))
    custom_modal = len(re.findall(r'<(?!UIModal)Modal[^>]*>', content))
    results.append(f"AdminNotifications.jsx: UIModal={ui_modal}, CustomModal={custom_modal}")
except Exception as e:
    results.append(f"AdminNotifications.jsx: ERROR - {e}")

# Check AdminEventManagement.jsx (UTF-16)
try:
    with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
        content = f.read()
    ui_modal = len(re.findall(r'<UIModal', content))
    custom_modal = len(re.findall(r'<(?!UIModal)Modal[^>]*>', content))
    results.append(f"AdminEventManagement.jsx: UIModal={ui_modal}, CustomModal={custom_modal}")
except Exception as e:
    results.append(f"AdminEventManagement.jsx: ERROR - {e}")

# Print results
for r in results:
    print(r)

# Summary
all_pass = True
for r in results:
    if 'CustomModal=0' not in r:
        all_pass = False

print(f"\n=== ALL USING UIModal: {'YES' if all_pass else 'NO'} ===")
sys.exit(0 if all_pass else 1)