#!/usr/bin/env python3
"""Read App.jsx structure - first 50 lines"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

# Print first 2000 characters
print(content[:2000])