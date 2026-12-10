with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend\\src\\components\\ui\\index.jsx', 'r') as f:
    content = f.read()
import re
vars = re.findall(r'--eh-\w+', content)
print("CSS vars found:", set(vars))