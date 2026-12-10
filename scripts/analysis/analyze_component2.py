#!/usr/bin/env python3
"""Analyze AdminEventManagement.jsx structure (UTF-16 encoded)"""

with open('frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16', errors='ignore') as f:
    content = f.read()

import re

print("=" * 60)
print("ADMIN EVENT MANAGEMENT - COMPONENT ANALYSIS")
print("=" * 60)
print()

# Find all div IDs or class names
ids = re.findall(r'id="[^"]*"', content)
print("Sample IDs:", ids[:20])

print()

# Find all class names
class_names = re.findall(r'className="[^"]*"', content)
print("Sample className:", class_names[:20])

print()

# Find headings
headings = re.findall(r'<h[1-6][^>]*>', content)
print("Headings found:", len(headings))
for h in headings[:15]:
    print("  ", h[:80])

print()

# Find buttons
buttons = re.findall(r'<button[^>]*>', content)
print("Buttons count:", len(buttons))
for b in buttons[:10]:
    print("  ", b[:80])

print()

# Find tables
tables = re.findall(r'<table[^>]*>', content)
print("Tables count:", len(tables))
for t in tables[:5]:
    print("  ", t[:80])

print()

# Find tab elements (case insensitive)
tabs = re.findall(r'(?i)tab[^>]*>', content)
print("Tab elements count:", len(tabs))
for tb in tabs[:10]:
    print("  ", tb[:80])

print()

# Find pagination
pagi = re.findall(r'(?i)pagination', content)
print("Pagination mentions:", len(pagi))

print()

# Find featured
feat = re.findall(r'(?i)featured', content)
print("Featured mentions:", len(feat))

print()

# Find permissions
perm = re.findall(r'(?i)permissions', content)
print("Permissions mentions:", len(perm))

print()

# Find summary
summ = re.findall(r'(?i)summary', content)
print("Summary mentions:", len(summ))

print()

# Find apiClient
ac = re.findall(r'apiClient', content)
print("apiClient mentions:", len(ac))

print()

# Find labels
lbl = re.findall(r'(?i)label', content)
print("Label mentions:", len(lbl))

print("=" * 60)