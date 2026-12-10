#!/usr/bin/env python3
"""Find sidebar structure in App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

# Search for "Sidebar" component
import re

# Find "Sidebar" or "sidebar" references
sidebar_positions = [m.start() for m in re.finditer('Sidebar', content)]
print("Sidebar found: " + str(len(sidebar_positions)) + " times")

# Find "adminEventManagement" references  
admin_em = [m.start() for m in re.finditer('adminEventManagement', content)]
print("adminEventManagement found: " + str(len(admin_em)) + " times")

# Find "all" as a tab or menu item
all_positions = [m.start() for m in re.finditer('\\ball\\b', content)]
print("\\"all\\" found: " + str(len(all_positions)) + " times (first 3)")
for p in all_positions[:3]:
    print("  At pos " + str(p) + ": " + repr(content[max(0,p-20):p+40]))

print()

# Look for the navigation section by finding where items are defined
# Look for patterns like className containing "admin-event" or similar
admin_event = [m.start() for m in re.finditer('admin-event', content)]
print("admin-event found: " + str(len(admin_event)) + " times (first 5)")
for p in admin_event[:5]:
    print("  At pos " + str(p) + ": " + repr(content[max(0,p-20):p+40]))