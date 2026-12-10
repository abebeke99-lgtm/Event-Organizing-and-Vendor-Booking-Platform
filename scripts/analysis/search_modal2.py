with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'rb') as f:
    content = f.read()
# Search for Modal in bytes
matches = [i for i in range(len(content)) if content[i:i+4] == b'Modal']
print(f'Found {len(matches)} byte references to Modal at positions: {matches[:10]}')

# Show context around first match
if matches:
    pos = matches[0]
    print(f'Context: {content[pos-20:pos+20]}')