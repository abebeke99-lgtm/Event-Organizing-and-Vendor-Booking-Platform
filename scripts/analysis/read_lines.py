#!/usr/bin/env python3
"""Read specific lines from App.jsx"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    lines = f.readlines()

# Print lines 10429-10480 (0-indexed) which is 10430-10480 (1-indexed)
print(f"Total lines: {len(lines)}")
print()
for i in range(10429, min(10480, len(lines))):
    line_num = i + 1
    line = lines[i]
    print(f'{line_num:5d}: {line[:150]}')