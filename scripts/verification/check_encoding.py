with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'rb') as f:
    content = f.read(200)
print('First 200 bytes:')
print(repr(content))
print()
print('Hex:')
for i in range(0, len(content), 16):
    hex_part = ' '.join(f'{b:02x}' for b in content[i:i+16])
    ascii_part = ''.join(chr(b) if 32 <= b < 127 else '.' for b in content[i:i+16])
    print(f'{i:04x}: {hex_part:<48} {ascii_part}')