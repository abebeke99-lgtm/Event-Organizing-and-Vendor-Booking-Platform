#!/usr/bin/env python3
"""Check App.jsx navigation - simple string search (ASCII only)"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

print("Simple string checks in App.jsx:")
print()

# Check for navigation-related strings
checks = [
    "nav.admin.allEvents",
    "nav.admin.dashboard",
    "nav.admin.settings",
    "nav.admin.users",
    "nav.admin.roles",
    "nav.admin.login",
]
for check in checks:
    if check in content:
        idx = content.find(check)
        context = content[max(0, idx-50):idx+100]
        print("  OK '" + check + "' found at position " + str(idx))
        print("    Context: " + repr(context[:100]))
    else:
        print("  FAIL '" + check + "' NOT found")

print()

# Check for sidebar items pattern
idx = content.find("items: [")
if idx >= 0:
    print("  OK 'items: [' found at position " + str(idx))
    context = content[idx:idx+200]
    print("    Context: " + repr(context))
else:
    print("  FAIL 'items: [' NOT found")

print()

# Look for the specific test pattern structure
events_ids = [m.start() for m in __import__('re').finditer("id: .events", content)]
print("events id patterns found: " + str(len(events_ids)))
for pos in events_ids[:5]:
    context = content[max(0, pos-20):pos+50]
    print("  At position " + str(pos) + ": " + repr(context))

print()

# Check for route patterns
route_patterns = ["allEvents", "dashboard", "sidebar"]
for p in route_patterns:
    if p in content:
        idx = content.find(p)
        print("  OK '" + p + "' found at position " + str(idx))
    else:
        print("  FAIL '" + p + "' NOT found")