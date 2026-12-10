with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'r', encoding='utf-16') as f:
    content = f.read()

# Replace custom Modal with UIModal in the category modals section
# Replace line 957-962: <Modal ... onClose={() => !saving && setModal(null)} >
old1 = '<Modal\\n          title={`${modal.action[0].toUpperCase()}${modal.action.slice(1)} event`}\\n          onClose={() => !saving && setModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setModal(null)}>Cancel</button>\\n              <button\\n                className={`button ${[\"reject\", \"cancel\", \"delete\"].includes(modal.action) ? \"danger\" : \"admin-event-primary\"}`}\\n                type="button"\\n                disabled={saving || [\"reject\", \"cancel\"].includes(modal.action) && modal.reason.trim().length < 5}\\n                onClick={runAction}\\n              >\\n                {saving ? \'Saving…\' : `Confirm ${modal.action}`}\\n              </button>\\n            </>\\n          )}>'
new1 = '<UIModal\\n          title={`${modal.action[0].toUpperCase()}${modal.action.slice(1)} event`}\\n          onClose={() => !saving && setModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setModal(null)}>Cancel</button>\\n              <button\\n                className={`button ${[\"reject\", \"cancel\", \"delete\"].includes(modal.action) ? \"danger\" : \"admin-event-primary\"}`}\\n                type="button"\\n                disabled={saving || [\"reject\", \"cancel\"].includes(modal.action) && modal.reason.trim().length < 5}\\n                onClick={runAction}\\n              >\\n                {saving ? \'Saving…\' : `Confirm ${modal.action}`}\\n              </button>\\n            </>\\n          )}>'

if old1 in content:
    content = content.replace(old1, new1)
    print('Replaced Modal #1 with UIModal')
else:
    print('Could not find Modal #1 pattern')

# Replace line 993-999: <Modal ... onClose={() => setModal(null)} >
old2 = '<Modal\\n          title={modal.detail.event.title}\\n          onClose={() => setModal(null)}\\n          footer={<button className="button secondary" type="button" onClick={() => setModal(null)}>Close</button>}>'
new2 = '<UIModal\\n          title={modal.detail.event.title}\\n          onClose={() => setModal(null)}\\n          footer={<button className="button secondary" type="button" onClick={() => setModal(null)}>Close</button>}>'

if old2 in content:
    content = content.replace(old2, new2)
    print('Replaced Modal #2 with UIModal')
else:
    print('Could not find Modal #2 pattern')

# Replace line 1003-1008: <Modal ... >
old3 = '<Modal\\n          title={categoryModal.kind === \'create\' ? \'Add category\' : `Edit ${categoryModal.category.name}`}\\n          onClose={() => !saving && setCategoryModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>\\n              <button className="button admin-event-primary" type="submit" form="admin-event-category-form" disabled={saving}>{saving ? \'Saving…\' : \'Save category\'}\\n            </>\\n          )}>'
new3 = '<UIModal\\n          title={categoryModal.kind === \'create\' ? \'Add category\' : `Edit ${categoryModal.category.name}`}\\n          onClose={() => !saving && setCategoryModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>\\n              <button className="button admin-event-primary" type="submit" form="admin-event-category-form" disabled={saving}>{saving ? \'Saving…\' : \'Save category\'}\\n            </>\\n          )}>'

if old3 in content:
    content = content.replace(old3, new3)
    print('Replaced Modal #3 with UIModal')
else:
    print('Could not find Modal #3 pattern')

# Replace line 1023-1035: <Modal ... >
old4 = '<Modal\\n          title=\"Delete category\"\\n          onClose={() => !saving && setCategoryModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>\\n              <button className="button danger" type="button" disabled={saving} onClick={deleteCategory}>{saving ? \'Deleting…\' : \'Delete category\'}\\n            </>\\n          )}>'
new4 = '<UIModal\\n          title=\"Delete category\"\\n          onClose={() => !saving && setCategoryModal(null)}\\n          footer={(\\n            <>\\n              <button className="button secondary" type="button" disabled={saving} onClick={() => setCategoryModal(null)}>Cancel</button>\\n              <button className="button danger" type="button" disabled={saving} onClick={deleteCategory}>{saving ? \'Deleting…\' : \'Delete category\'}\\n            </>\\n          )}>'

if old4 in content:
    content = content.replace(old4, new4)
    print('Replaced Modal #4 with UIModal')
else:
    print('Could not find Modal #4 pattern')

with open('C:\\Users\\user\\Pictures\\Event-Organizing-and-Vendor-Booking-Platform\\frontend/src/AdminEventManagement.jsx', 'w', encoding='utf-16') as f:
    f.write(content)
    
print('Done!')