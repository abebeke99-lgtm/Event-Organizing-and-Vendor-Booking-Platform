import re

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'r', encoding='utf-8') as f:
    content = f.read()

# Replace custom Modal with UIModal - find the Modal JSX and replace <Modal with <UIModal
# We need to replace <Modal with <UIModal and </Modal> with </UIModal>

# Find all <Modal occurrences and replace
# Pattern 1: <Modal (without UIModal)
old1 = '<Modal title=\"Archive notification\" onClose={closeModal} className=\"notification-confirm-modal\" footer={(\n          <>\n            <button className=\"button secondary\" type=\"button\" onClick={closeModal} disabled={busy}>Cancel</button>\n            <button className=\"button notification-danger-button\" type=\"button\" onClick={() => void confirmArchive()} disabled={busy}><Archive size={15}/>{busy ? \'Archiving…\' : \'Archive\'}</button>\n          </>\\n        )}>'
new1 = '<UIModal open={modal !== \"\"} title=\"Archive notification\" onClose={closeModal} className=\"notification-confirm-modal\" footer={(\n          <>\n            <button className=\"button secondary\" type=\"button\" onClick={closeModal} disabled={busy}>Cancel</button>\n            <button className=\"button notification-danger-button\" type=\"button\" onClick={() => void confirmArchive()} disabled={busy}><Archive size={15}/>{busy ? \'Archiving…\' : \'Archive\'}</button>\n          </>\\n        )}>'

if old1 in content:
    content = content.replace(old1, new1)
    print('Replaced Modal #1 with UIModal')
else:
    print('Could not find Modal #1 pattern')

# Pattern 2: <Modal title={...} onClose={closeModal}
# Find and replace the Modal in the details section
# Looking at line 724 area
old2 = '<Modal title={detail.row.kind === \'campaign\' ? \'Notification Details & History\' : \'Notification Details\' } onClose={closeModal} className=\"notification-details-modal\">'
new2 = '<UIModal open={modal === \"details\"} title={detail.row.kind === \'campaign\' ? \'Notification Details & History\' : \'Notification Details\' } onClose={closeModal} className=\"notification-details-modal\">'

if old2 in content:
    content = content.replace(old2, new2)
    print('Replaced Modal #2 with UIModal')
else:
    print('Could not find Modal #2 pattern')

# Pattern 3: The form modal - need to check
# Looking at the structure, the form modal was already replaced earlier (the diff showed this)
# Let me check if there are any remaining custom Modals

# Show remaining custom Modals
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'Modal' in line and 'UIModal' not in line and 'notificationModalOpen' not in line:
        print(f'Line {i} (custom Modal): {line[:150]}')
        
with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminNotifications.jsx', 'w', encoding='utf-8') as f:
    f.write(content)
    
print('Done!')