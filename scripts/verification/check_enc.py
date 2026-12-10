with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'rb') as f:
    start = f.read(4)
print('First 4 bytes:', start.hex())
print('Is UTF-16 LE BOM:', start[:2] == b'\xff\xfe')