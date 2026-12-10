#!/usr/bin/env python3
"""Find navigation items in App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    lines = f.readlines()

# Print lines that contain interesting navigation-related terms
for i, line in enumerate(lines[:100], 1):
    line_str = line.decode() if isinstance(line, bytes) else line
    lower = line_str.lower()
    if any(term in lower for term in ['id:', 'item', 'nav', 'sidebar', 'menu', 'events', 'dashboard']):
        # Clean up the line for display
        clean = line_str.replace('\u2713', '[X]').replace('\u2717', '[X]')
        print(f"{i:4d}: {clean[:100]}")