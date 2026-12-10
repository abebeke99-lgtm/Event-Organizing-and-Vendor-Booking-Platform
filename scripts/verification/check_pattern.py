#!/usr/bin/env python3
"""Check if the full test pattern exists in App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

import re

# The exact test pattern from adminEventManagement.test.js line 17
test_pattern = "id: 'events',{[}\s\S]*?items: \\[['events', 'nav.admin.allEvents'\\]\\]"
# Simplified - look for the key components
checks = {
    "id: 'events'": "id: 'events'" in content,
    "items: [": "items: [" in content,
    "nav.admin.allEvents": "nav.admin.allEvents" in content,
}

print("Pattern checks in App.jsx:")
for name, result in checks.items():
    status = "✓" if result else "✗"
    print("  " + status + " " + name)

# Try the regex
pattern = r"id: 'events',[\s\S]*?items: \\[[' + "'" + "events" + "'" + ", 'nav.admin.allEvents'\\]\\]"
# Simpler - just check if the components are in sequence
import re
# Check for id: 'events' followed by items pattern
id_pos = content.find("id: 'events'")
if id_pos >= 0:
    after_id = content[id_pos:id_pos+200]
    has_items = "items:" in after_id
    print("\nAfter id: 'events', within 200 chars:")
    print("  items: found: " + str(has_items))