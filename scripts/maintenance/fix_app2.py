#!/usr/bin/env python3
"""Fix App.jsx - add id: 'events' navigation item"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

import re

# Find all occurrences of "id: " patterns
id_patterns = list(re.finditer(r"id: '[^']'", content))
positions = [(m.start(), m.group()) for m in id_patterns]
print("Existing id: patterns found: " + str(len(positions)))
for pos, text in positions[:15]:
    print("  At pos " + str(pos) + ": " + text)

print()

# Look for "items: [" pattern
items_pos = content.find("items: [")
print("items: [ found at:", items_pos)

# Look for sidebar or navigation section headers
matches = list(re.finditer(r'(?i)(sidebar|navigation|Menu|menu)', content))
print("Navigation patterns found: " + str(len(matches)))
for m in matches[:5]:
    print("  At pos " + str(m.start()) + ": " + repr(content[max(0,m.start()-30):m.start()+50]))

print()

# Search for where menu items are defined - look for pattern: '...', items: ['
# Let's find the general area by looking for common menu item patterns
# like "dashboard", "events", "admin" near "items"
for search_term in ['dashboard', 'events', 'admin']:
    matches = list(re.finditer(search_term, content))
    if matches:
        # Get the first match position
        pos = matches[0].start()
        context = content[max(0,pos-50):pos+100]
        print("Term '" + search_term + "' at pos " + str(pos) + ": " + repr(context[:80]))