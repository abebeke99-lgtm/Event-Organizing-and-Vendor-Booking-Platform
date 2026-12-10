#!/usr/bin/env python3
"""Explore App.jsx structure"""

with open('frontend/src/App.jsx', 'r', encoding='utf-16-le', errors='ignore') as f:
    content = f.read()

print("Total length:", len(content))
print()

# Print first 500 chars with positions
for i in range(0, min(500, len(content)), 50):
    chunk = content[i:i+50]
    # Replace problematic chars
    chunk = chunk.replace('\u2713', '[X]')
    chunk = chunk.replace('\u2717', '[X]')
    print(f"Position {i:4d}: {chunk}")