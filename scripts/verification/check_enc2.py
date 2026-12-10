with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminBookingManagement.jsx', 'rb') as f:
    start = f.read(20)
print('First 20 bytes:', start.hex())
print('First char:', chr(start[0]) if start[0] < 128 else 'Non-ASCII')