#!/usr/bin/env python3
"""Check App.jsx navigation - simple string search"""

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
        # Find position
        idx = content.find(check)
        context = content[max(0, idx-50):idx+100]
        print(f"  ✓ '{check}' found at position {idx}")
        print(f"    Context: {repr(context[:100])}")
    else:
        print(f"  ✗ '{check}' NOT found")

print()

# Check for sidebar items pattern - look for "items: ["
idx = content.find("items: [")
if idx >= 0:
    print("Found 'items: [' at position", idx)
    context = content[idx:idx+200]
    print("  Context:", repr(context))
else:
    print("  ✗ 'items: [' NOT found")

print()

# Look for the specific test pattern structure
# The test expects: id: 'events',[\s\S]*?items: [['events', 'nav.admin.allEvents']]
# Let's find any 'events' id patterns
events_ids = [m.start() for m in __import__('re').finditer("id: .events", content)]
print("events id patterns found:", len(events_ids))
for pos in events_ids[:5]:
    context = content[max(0, pos-20):pos+50]
    print("  At position", pos, ":", repr(context))

print()

# Check for the admin navigation source integration
# Look for how routes are defined
route_patterns = ["allEvents", "dashboard", "sidebar"]
for p in route_patterns:
    if p in content:
        idx = content.find(p)
        print(f"  ✓ '{p}' found at position {idx}")
    else:
        print(f"  ✗ '{p}' NOT found")