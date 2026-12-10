with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r') as f:
    content = f.read()
# Search for Modal
import re
# Find any Modal references
matches = re.findall(r'Modal', content)
print(f'Found {len(matches)} Modal references total')

# Find <Modal or </Modal or <UIModal patterns
for pattern in ['<Modal', '</Modal', '<UIModal', '\"Modal\"', '\'Modal\'']:
    matches = re.findall(pattern, content)
    if matches:
        print(f'Pattern "{pattern}": {len(matches)} matches')
        for m in matches[:5]:
            print(f'  {m}')

# Show lines containing Modal
lines = content.split('\n')
for i, line in enumerate(lines, 1):
    if 'Modal' in line:
        print(f'Line {i}: {line[:150]}')