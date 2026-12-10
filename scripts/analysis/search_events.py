#!/usr/bin/env python3
"""Search for events in nav_structure.txt"""

with open('nav_structure.txt', 'r', encoding='utf-8', errors='ignore') as f:
    content = f.read()

import re

# Find 'events' references
positions = [m.start() for m in re.finditer('events', content, re.IGNORECASE)]
print('events found: ' + str(len(positions)) + ' times')
for p in positions[:5]:
    print('  At pos ' + str(p) + ': ' + repr(content[max(0,p-30):p+50]))

print()

# Find 'allEvents' references
positions2 = [m.start() for m in re.finditer('allEvents', content, re.IGNORECASE)]
print('allEvents found: ' + str(len(positions2)) + ' times')
for p in positions2[:5]:
    print('  At pos ' + str(p) + ': ' + repr(content[max(0,p-30):p+50]))

print()

# Find 'admin' references
positions3 = [m.start() for m in re.finditer('admin', content, re.IGNORECASE)]
print('admin found: ' + str(len(positions3)) + ' times')
for p in positions3[:5]:
    print('  At pos ' + str(p) + ': ' + repr(content[max(0,p-30):p+50]))