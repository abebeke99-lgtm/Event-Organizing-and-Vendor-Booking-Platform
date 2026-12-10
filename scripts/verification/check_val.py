import re

# Check AdminBookingManagement.jsx for form validation (UTF-8)
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

print("=== AdminBookingManagement.jsx Form Validation ===")
error_patterns = ['setError', 'errorText', 'admin-booking-alert']
for pattern in error_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

notice_patterns = ['setNotice', 'admin-booking-alert success']
for pattern in notice_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

form_fields = ['required', 'minLength', 'maxLength', 'onChange']
for pattern in form_fields:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

print()

# Check AdminNotifications.jsx for form validation (UTF-8)
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

print("=== AdminNotifications.jsx Form Validation ===")
error_patterns = ['setError', 'errorMessage', 'alert error']
for pattern in error_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

notice_patterns = ['setNotice', 'alert success']
for pattern in notice_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

form_fields = ['required', 'minLength', 'maxLength', 'onChange']
for pattern in form_fields:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

print()

# Check AdminEventManagement.jsx for form validation (UTF-16)
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

print("=== AdminEventManagement.jsx Form Validation ===")
error_patterns = ['setError', 'errorText', 'alert error']
for pattern in error_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

notice_patterns = ['setNotice', 'alert success']
for pattern in notice_patterns:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')

form_fields = ['required', 'minLength', 'maxLength', 'onChange']
for pattern in form_fields:
    count = len(re.findall(pattern, content))
    print(f'  {pattern}: {count} occurrences')