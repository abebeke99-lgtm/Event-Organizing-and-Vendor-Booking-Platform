#!/usr/bin/env python3
"""Check App.jsx navigation structure"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

import re

# Find the navigation section
# Look for nav patterns
nav_matches = re.findall(r'nav\.\\w+', content)
print("Navigation patterns found:", list(set(nav_matches))[:20])

print()

# Look for menu items with id and items
item_matches = re.findall(r'id: .\'[^\']\',\s*items: .\\[', content)
print("Item definitions found:", len(item_matches))
for m in item_matches[:10]:
    print("  ", m[:80])

print()

# Look for the admin routes
admin_routes = re.findall(r'admin\\.\\w+', content)
print("Admin routes:", list(set(admin_routes))[:20])

print()

# Find the sidebar/navigation section
# Look for patterns like: items: [['...', 'nav.'...
sidebar_items = re.findall(r'items: .\\[[^\\]]+\\]', content)
print("Sidebar items count:", len(sidebar_items))
for s in sidebar_items[:5]:
    print("  ", s[:100])