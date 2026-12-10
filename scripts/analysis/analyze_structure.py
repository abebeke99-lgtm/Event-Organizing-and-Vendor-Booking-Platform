#!/usr/bin/env python3
"""Analyze App.jsx structure"""

with open('frontend/src/App.jsx', 'r', encoding='utf-8', errors='ignore') as f:
    content = f.read()

lines = content.split('\n')

# Print lines 1040-1100 (1-indexed)
print("Lines 1040-1100:")
for i in range(1039, min(1100, len(lines))):
    line_num = i + 1
    line = lines[i]
    print(f'{line_num:5d}: {line[:120]}')