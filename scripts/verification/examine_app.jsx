#!/usr/bin/env python3
"""Examine App.jsx around line 10459"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    lines = f.readlines()

# Print lines 10420-10480 (0-indexed: 10419-10479)
print("Lines 10430-10490 (1-indexed):")
for i in range(10429, min(10490, len(lines))):
    line_num = i + 1
    # Clean up the line for display
    line = lines[i].replace('\u2713', '[CHECK]').replace('\u2717', '[X]')
    # Remove trailing whitespace/newline
    line = line.rstrip()
    print(f"{line_num:5d}: {line}")