#!/usr/bin/env python3
"""Read App.jsx structure - first 50 lines"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

# Print first 2000 characters, replacing problematic chars
output = content[:2000]
# Replace checkmark with X
output = output.replace('\u2713', 'X')
output = output.replace('\u2717', 'X')
print(output)