#!/usr/bin/env python3
"""Read adminNavigation.js structure"""

with open('frontend/src/adminNavigation.js', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

with open('nav_structure.txt', 'w', encoding='utf-8') as f:
    f.write(content[:3000])

print("Written to nav_structure.txt")