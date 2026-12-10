#!/usr/bin/env python3
"""Check if the full test pattern exists in App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

import re

print("Checking App.jsx pattern components:")
print()

# Check for id: 'events'
if "id: 'events'" in content:
    print("✓ id: 'events' found")
    # Find its position
    id_pos = content.find("id: 'events'")
    # Get context after it
    context = content[id_pos:id_pos+300]
    print("  Context after id: 'events':")
    # Check if items: is nearby
    if "items:" in context:
        print("  ✓ items: found within 300 chars")
    else:
        print("  ✗ items: NOT found within 300 chars")
else:
    print("✗ id: 'events' NOT found")

print()

# Check for nav.admin.allEvents
if "nav.admin.allEvents" in content:
    print("✓ nav.admin.allEvents found")
else:
    print("✗ nav.admin.allEvents NOT found")

print()

# Check for the items pattern with events
if "items: [['events'" in content:
    print("✓ items: [['events' found")
else:
    print("✗ items: [['events' NOT found")

print()

# Try regex match for the test pattern
# The test uses: /id: 'events',[\s\S]*?items: [['events', 'nav.admin.allEvents']]/
# Let's try a simpler regex
pattern = r"id: 'events'.+items:.*events.*nav\.admin\.allEvents"
match = re.search(pattern, content)
if match:
    print("✓ Regex pattern matched!")
    print("  Matched:", repr(match.group()[:80]))
else:
    print("✗ Regex pattern NOT matched")