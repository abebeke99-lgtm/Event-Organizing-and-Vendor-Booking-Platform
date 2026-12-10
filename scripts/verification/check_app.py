#!/usr/bin/env python3
"""Check App.jsx for id: 'events'"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16', errors='ignore') as f:
    content = f.read()

print("Checking App.jsx for id: 'events'...")
if "id: 'events'" in content:
    print("  ✓ id: 'events' found in App.jsx")
    idx = content.find("id: 'events'")
    print("  Context:", repr(content[idx:idx+80]))
else:
    print("  ✗ id: 'events' NOT found in App.jsx")

print()

# Check for the items pattern
items_pattern = "items: [['events', 'nav.admin.allEvents']]"
if items_pattern in content:
    print("  ✓ items: [['events', 'nav.admin.allEvents']] found")
else:
    print("  ✗ items: [['events', 'nav.admin.allEvents']] NOT found")

print()

# Check for nav.admin.allEvents
if "nav.admin.allEvents" in content:
    print("  ✓ nav.admin.allEvents found")
else:
    print("  ✗ nav.admin.allEvents NOT found")

print()

# Check for the full test pattern from test line 17
test_pattern = "id: 'events',[\\s\\S]*?items: \\[\['events', 'nav\\.admin\\.allEvents'\\]\\]"
import re
match = re.search(test_pattern, content)
if match:
    print("  ✓ Full test pattern matched")
    print("  Matched:", repr(match.group()[:80]))
else:
    print("  ✗ Full test pattern NOT matched")