import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Replace all <Modal with <UIModal
content = content.replace('<Modal', '<UIModal')
print('Replaced all <Modal with <UIModal')

# Replace all </Modal> with </UIModal>
content = content.replace('</Modal>', '</UIModal>')
print('Replaced all </Modal> with </UIModal>')

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'w', encoding='utf-8') as f:
    f.write(content)
    
print('Done!')