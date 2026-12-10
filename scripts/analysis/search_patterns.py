#!/usr/bin/env python3
"""Search patterns in App structure"""

with open('app_structure.txt', 'r', encoding='utf-8', errors='ignore') as f:
    content = f.read()

import re

# Find 'sidebar' or 'navigation' references
for pattern in ['sidebar', 'navigation', 'menu', 'items:']:
    positions = [m.start() for m in re.finditer(pattern, content, re.IGNORECASE)]
    print('Pattern "' + pattern + '": found ' + str(len(positions)) + ' times')
    for p in positions[:3]:
        print('  At pos ' + str(p) + ': ' + repr(content[max(0,p-30):p+50]))