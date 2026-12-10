#!/usr/bin/env python3
"""Fix App.jsx - remove null character and corrupted navigation code"""

with open('frontend/src/App.jsx', 'r', encoding='utf-8', errors='ignore') as f:
    lines = f.readlines()

# The issue is at lines 10459-10460 (1-indexed)
# Line 10459 (0-indexed: 10458): null character \x00
# Line 10460 (0-indexed: 10459): corrupted navigation code with null chars

# We need to:
# 1. Remove the null character at line 10459
# 2. Remove the corrupted navigation code at line 10460 (it's outside the component structure)

# Let's identify the exact lines (0-indexed)
line_10459 = 10458  # 0-indexed
line_10460 = 10459  # 0-indexed

print(f"Line {line_10459+1} (1-indexed): {repr(lines[line_10459][:50])}")
print(f"Line {line_10460+1} (1-indexed): {repr(lines[line_10460][:50])}")

# Remove both problematic lines
# Keep lines before 10459, skip lines 10459-10460, keep lines after 10460
new_lines = lines[:line_10459] + lines[line_10460+1:]

# Verify the fix
print(f"\nTotal lines after fix: {len(new_lines)}")
print(f"Line {len([l for l in new_lines if l.strip()])} non-empty lines")

# Write the fixed file
with open('frontend/src/App.jsx', 'w', encoding='utf-8', errors='ignore') as f:
    f.writelines(new_lines)

print("Fixed App.jsx - removed null character and corrupted navigation code")