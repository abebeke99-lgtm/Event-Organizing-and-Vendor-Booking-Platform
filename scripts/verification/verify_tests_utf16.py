#!/usr/bin/env python3
"""Verify failing test conditions in AdminEventManagement.jsx (UTF-16)"""

with open('frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16', errors='ignore') as f:
    content = f.read()

print("=" * 60)
print("ADMIN EVENT MANAGEMENT - TEST VERIFICATION (UTF-16)")
print("=" * 60)
print()

# Test 1: Labels
print("Test 1: Labels check")
labels = ['All Events', 'Pending', 'Approved', 'Rejected', 'Featured', 'Categories']
for label in labels:
    # Check both single and double quote formats - need to handle UTF-16
    single_quote = "label: '" + label + "'"
    double_quote = 'label: "' + label + '"'
    # Also check with null bytes
    single_quote_nb = "\x00".join(list(single_quote))
    double_quote_nb = "\x00".join(list(double_quote))
    
    if single_quote in content:
        print("  OK label: '" + label + "' found")
    elif double_quote in content:
        print("  OK label: \"" + label + "\" found")
    elif single_quote_nb in content:
        print("  OK label: '" + label + "' found (with NB)")
    elif double_quote_nb in content:
        print("  OK label: \"" + label + "\" found (with NB)")
    else:
        print("  FAIL label: '" + label + "' NOT found")
print()

# Test 2: response.data.summary
print("Test 2: response.data.summary")
if "response.data.summary" in content:
    print("  OK response.data.summary found")
else:
    print("  FAIL response.data.summary NOT found")
print()

# Test 3: tabCounts
print("Test 3: tabCounts")
if "tabCounts" in content:
    print("  OK tabCounts found")
else:
    print("  FAIL tabCounts NOT found")
print()

# Test 4: Management text
print("Test 4: Management text")
management_text = "Manage, review, approve, and organize platform events."
if management_text in content:
    print("  OK Management text found")
else:
    print("  FAIL Management text NOT found")
print()

# Test 5: id: 'events',...items
print("Test 5: id: 'events' navigation")
if "id: 'events'" in content:
    print("  OK id: 'events' found")
else:
    print("  FAIL id: 'events' NOT found")
print()

# Test 6: Navigation routes
print("Test 6: Navigation routes")
nav_routes = ["'pending-events': 'events.view'", "'approved-events': 'events.view'", "'rejected-events': 'events.view'"]
for route in nav_routes:
    if route in content:
        print("  OK " + route + " found")
    else:
        print("  FAIL " + route + " NOT found")
print()

# Test 7: API routes in page source
print("Test 7: API routes")
api_routes = [
    "apiClient.get('/admin/events'",
    "apiClient.post('/admin/events'",
    "apiClient.patch(`/admin/events/${eventId}`",
    "apiClient.post(`/admin/events/${eventId}/media`",
    "apiClient.delete(`/admin/events/${modal.event.id}`",
    "apiClient.get('/admin/categories'",
    "apiClient.post('/admin/categories'",
    "apiClient.patch(`/admin/categories/${category.id}/status`",
]
for route in api_routes:
    if route in content:
        print("  OK " + route + " found")
    else:
        print("  FAIL " + route + " NOT found")
print()

# Test 8: Filters, featured, pageSize, image.size, permissions
print("Test 8: Filters and settings")
checks = [
    ("filters.eventDate", "filters.eventDate"),
    ("featured: true", "featured: true"),
    ("pageSize: pagination.pageSize", "pageSize: pagination.pageSize"),
    ("image.size > 5 * 1024 * 1024", "image.size > 5 * 1024 * 1024"),
    ("permissions.approve && statusValue === 'pending_approval'", "permissions.approve"),
    ("permissions.delete && event.can_delete", "permissions.delete"),
]
for pattern, label in checks:
    if pattern in content:
        print("  OK " + label + " found")
    else:
        print("  FAIL " + label + " NOT found")
print()

# Test 9: No mockEvents/fakeEvents/sampleEvents
print("Test 9: No mock data")
bad_patterns = ['mockEvents', 'fakeEvents', 'sampleEvents']
for pattern in bad_patterns:
    if pattern in content:
        print("  FAIL " + pattern + " found (BAD)")
    else:
        print("  OK " + pattern + " NOT found (GOOD)")
print()

# Test 10: Media queries
print("Test 10: Media queries")
media_checks = [
    "@media(max-width:1000px)",
    "@media(max-width:760px)",
    "@media(max-width:520px)",
]
for pattern in media_checks:
    if pattern in content:
        print("  OK " + pattern + " found")
    else:
        print("  FAIL " + pattern + " NOT found")
print()

# Test 11: Table styles
print("Test 11: Table styles")
table_style = ".admin-event-table-scroll{width:100%;overflow:auto"
if table_style in content:
    print("  OK " + table_style + " found")
else:
    print("  FAIL " + table_style + " NOT found")

print()
print("=" * 60)
print("ANALYSIS COMPLETE")
print("=" * 60)