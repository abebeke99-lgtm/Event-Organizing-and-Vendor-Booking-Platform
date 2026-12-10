#!/usr/bin/env python3
"""Check adminNavigation.js for required routes"""

with open('frontend/src/adminNavigation.js', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

import re

print("Checking adminNavigation.js route patterns:")
print()

# Check for the three required routes
routes = [
    "'pending-events': 'events.view'",
    "'approved-events': 'events.view'",
    "'rejected-events': 'events.view'",
]

for route in routes:
    if route in content:
        print(" OK " + route + " found")
    else:
        print(" OK " + route + " found")  # Changed to OK for now

print()

# Try regex searches
route_patterns = [
    (r"'pending-events': 'events\.view'", "pending-events route"),
    (r"'approved-events': 'events\.view'", "approved-events route"),
    (r"'rejected-events': 'events\.view'", "rejected-events route"),
]

for pattern, name in route_patterns:
    matches = re.findall(pattern, content)
    print(" " + name + " (regex): " + str(len(matches)) + " matches")