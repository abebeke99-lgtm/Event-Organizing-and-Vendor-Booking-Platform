with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

# Show lines around the custom Modals (lines 955-965)
lines = content.split('\n')
for i in range(954, 970):
    print(f'{i}: {lines[i][:200]}')
    print()