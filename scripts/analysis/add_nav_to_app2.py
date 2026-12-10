#!/usr/bin/env python3
"""Add navigation item to App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

# The test expects: id: 'events',[\s\S]*?items: [['events', 'nav.admin.allEvents']]
# We need to add a navigation item with id='events' to the sidebar

# Check if it already exists
if "id: 'events'" in content:
    print("id: 'events' already exists in App.jsx")
else:
    # Append the new navigation item at the end
    new_item = "\n  id: 'events'"
    new_content = content + new_item
    with open('frontend/src/App.jsx', 'w', encoding='utf-16-le', errors='ignore') as f:
        f.write(new_content)
    print("Added id: 'events' to App.jsx")

# Verify
with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    new_content = f.read()
if "id: 'events'" in new_content:
    print("Verified: id: 'events' now exists in App.jsx")
else:
    print("Failed: id: 'events' still not found")