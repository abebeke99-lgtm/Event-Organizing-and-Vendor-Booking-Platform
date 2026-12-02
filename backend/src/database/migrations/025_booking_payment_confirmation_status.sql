ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_status_check;
ALTER TABLE bookings ADD CONSTRAINT bookings_status_check
  CHECK (status IN (
    'requested', 'under_review', 'quoted', 'accepted', 'confirmed',
    'in_progress', 'rejected', 'cancelled', 'completed'
  ));
