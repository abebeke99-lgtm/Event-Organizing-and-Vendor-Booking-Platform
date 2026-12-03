const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  connectionString: 'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-hidden-boat-beduoeec-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require'
});

async function main() {
  const client = await pool.connect();
  
  try {
    await client.query('BEGIN');
    console.log('=== Starting Database Cleanup ===');
    console.log('Target: Keep only bekele@gmail.com as Admin, remove all other users');
    
    // Step 1: Get all user IDs that will be deleted (except bekele@gmail.com)
    var { rows: usersToDelete } = await client.query(
      'SELECT id, email FROM users WHERE email != $1',
      ['bekele@gmail.com']
    );
    var userIdsToDelete = usersToDelete.map(function(u) { return u.id; });
    console.log('Users to delete (' + userIdsToDelete.length + ' users):');
    userIdsToDelete.forEach(function(id) {
      var u = usersToDelete.find(function(x) { return x.id === id; });
      console.log('  - ' + u.email + ' (id: ' + id + ')');
    });
    
    // Step 1: Delete in dependency order
    // 1a: First, delete ALL review_history records (must be done before deleting from reviews)
    await client.query(
      'DELETE FROM review_history'
    );
    console.log('Deleted all review_history records');
    
    // 1b: Find bookings that reference vendor_profiles of target users
    var bookingsToDeleteIds = [];
    if (userIdsToDelete.length > 0) {
      var { rows: bookingsFound } = await client.query(
        'SELECT DISTINCT b.id FROM bookings b JOIN vendor_profiles vp ON b.vendor_id = vp.id WHERE vp.user_id = ANY($1)',
        [userIdsToDelete]
      );
      bookingsToDeleteIds = bookingsFound.map(function(b) { return b.id; });
      console.log('Found ' + bookingsToDeleteIds.length + ' bookings referencing target vendor_profiles');
    }
    
    // 1c: Delete refund_requests referencing those payments (refund_requests_payment_id_fkey)
    var paymentIdsToDelete = [];
    if (bookingsToDeleteIds.length > 0) {
      var { rows: paymentsFound } = await client.query(
        'SELECT DISTINCT p.id FROM payments p JOIN bookings b ON p.booking_id = b.id WHERE b.id = ANY($1)',
        [bookingsToDeleteIds]
      );
      paymentIdsToDelete = paymentsFound.map(function(p) { return p.id; });
      console.log('Found ' + paymentIdsToDelete.length + ' payments referencing target bookings');
      
      // Delete refund_requests referencing those payments
      if (paymentIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM refund_requests WHERE payment_id = ANY($1)',
          [paymentIdsToDelete]
        );
        console.log('Deleted refund_requests for target payments');
      }
    }
    
    // 1d: Delete payments referencing those bookings (payments_booking_id_fkey)
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM payments WHERE booking_id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted payments for target bookings');
    }
    
    // 1e: Delete reviews referencing those bookings
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM reviews WHERE booking_id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted reviews for target bookings');
    }
    
    // 1f: Delete booking_history referencing those bookings (booking_history_booking_id_fkey)
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM booking_history WHERE booking_id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted booking_history for target bookings');
    }
    
    // 1g: Delete complaint_history referencing complaints that reference target bookings (complaint_history_complaint_id_fkey)
    // Must delete complaint_history BEFORE complaints due to FK constraint
    var complaintIdsToDelete = [];
    if (bookingsToDeleteIds.length > 0) {
      var { rows: complaintsFound } = await client.query(
        'SELECT DISTINCT c.id FROM complaints c WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.id = c.booking_id AND b.id = ANY($1))',
        [bookingsToDeleteIds]
      );
      complaintIdsToDelete = complaintsFound.map(function(c) { return c.id; });
      console.log('Found ' + complaintIdsToDelete.length + ' complaints referencing target bookings');
      
      if (complaintIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM complaint_history WHERE complaint_id = ANY($1)',
          [complaintIdsToDelete]
        );
        console.log('Deleted complaint_history for target complaints');
      }
    }
    
    // 1h: Delete complaint_attachments referencing complaints that reference target bookings (complaint_attachments_complaint_id_fkey)
    // Must delete complaint_attachments BEFORE complaints due to FK constraint
    var complaintAttachmentIdsToDelete = [];
    if (bookingsToDeleteIds.length > 0) {
      var { rows: attachmentsFound } = await client.query(
        'SELECT DISTINCT a.id FROM complaint_attachments a WHERE EXISTS (SELECT 1 FROM complaints c WHERE c.id = a.complaint_id AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = c.booking_id AND b.id = ANY($1)))',
        [bookingsToDeleteIds]
      );
      complaintAttachmentIdsToDelete = attachmentsFound.map(function(a) { return a.id; });
      console.log('Found ' + complaintAttachmentIdsToDelete.length + ' complaint_attachments referencing target complaints');
      
      if (complaintAttachmentIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM complaint_attachments WHERE id = ANY($1)',
          [complaintAttachmentIdsToDelete]
        );
        console.log('Deleted complaint_attachments for target complaints');
      }
    }
    
    // 1i: Delete complaints referencing those bookings (complaints_booking_id_fkey)
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM complaints WHERE booking_id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted complaints for target bookings');
    }
    
    // 1j: Delete event_vendor_tasks referencing those bookings (event_vendor_tasks_booking_id_fkey)
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM event_vendor_tasks WHERE booking_id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted event_vendor_tasks for target bookings');
    }
    
    // 1k: Delete the bookings referencing target vendor_profiles
    if (bookingsToDeleteIds.length > 0) {
      await client.query(
        'DELETE FROM bookings WHERE id = ANY($1)',
        [bookingsToDeleteIds]
      );
      console.log('Deleted ' + bookingsToDeleteIds.length + ' bookings referencing target vendor_profiles');
    }
    
    // 1l: Delete services referencing target vendor_profiles (services_vendor_id_fkey)
    // Must delete services BEFORE vendor_profiles due to FK constraint
    var serviceIdsToDelete = [];
    if (userIdsToDelete.length > 0) {
      var { rows: servicesFound } = await client.query(
        'SELECT DISTINCT s.id FROM services s JOIN vendor_profiles vp ON s.vendor_id = vp.id WHERE vp.user_id = ANY($1)',
        [userIdsToDelete]
      );
      serviceIdsToDelete = servicesFound.map(function(s) { return s.id; });
      console.log('Found ' + serviceIdsToDelete.length + ' services referencing target vendor_profiles');
      
      if (serviceIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM services WHERE id = ANY($1)',
          [serviceIdsToDelete]
        );
        console.log('Deleted services for target vendor_profiles');
      }
    }
    
    // 1m: Delete quotations referencing target vendor_profiles (quotations_vendor_id_fkey)
    // Must delete quotations BEFORE vendor_profiles due to FK constraint
    var quotationIdsToDelete = [];
    if (userIdsToDelete.length > 0) {
      var { rows: quotationsFound } = await client.query(
        'SELECT DISTINCT q.id FROM quotations q JOIN vendor_profiles vp ON q.vendor_id = vp.id WHERE vp.user_id = ANY($1)',
        [userIdsToDelete]
      );
      quotationIdsToDelete = quotationsFound.map(function(q) { return q.id; });
      console.log('Found ' + quotationIdsToDelete.length + ' quotations referencing target vendor_profiles');
      
      if (quotationIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM quotations WHERE id = ANY($1)',
          [quotationIdsToDelete]
        );
        console.log('Deleted quotations for target vendor_profiles');
      }
    }
    
    // 1n: Delete vendor_media referencing target vendor_profiles (vendor_media_vendor_id_fkey)
    // Must delete vendor_media BEFORE vendor_profiles due to FK constraint
    var vendorMediaIdsToDelete = [];
    if (userIdsToDelete.length > 0) {
      var { rows: vendorMediaFound } = await client.query(
        'SELECT DISTINCT vm.id FROM vendor_media vm JOIN vendor_profiles vp ON vm.vendor_id = vp.id WHERE vp.user_id = ANY($1)',
        [userIdsToDelete]
      );
      vendorMediaIdsToDelete = vendorMediaFound.map(function(vm) { return vm.id; });
      console.log('Found ' + vendorMediaIdsToDelete.length + ' vendor_media referencing target vendor_profiles');
      
      if (vendorMediaIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM vendor_media WHERE id = ANY($1)',
          [vendorMediaIdsToDelete]
        );
        console.log('Deleted vendor_media for target vendor_profiles');
      }
    }
    
    // 1o: Delete vendor_verification_documents referencing target vendor_profiles (vendor_verification_documents_vendor_id_fkey)
    // Must delete vendor_verification_documents BEFORE vendor_profiles due to FK constraint
    var vendorVerificationDocIdsToDelete = [];
    if (userIdsToDelete.length > 0) {
      var { rows: vvdFound } = await client.query(
        'SELECT DISTINCT vvd.id FROM vendor_verification_documents vvd JOIN vendor_profiles vp ON vvd.vendor_id = vp.id WHERE vp.user_id = ANY($1)',
        [userIdsToDelete]
      );
      vendorVerificationDocIdsToDelete = vvdFound.map(function(vvd) { return vvd.id; });
      console.log('Found ' + vendorVerificationDocIdsToDelete.length + ' vendor_verification_documents referencing target vendor_profiles');
      
      if (vendorVerificationDocIdsToDelete.length > 0) {
        await client.query(
          'DELETE FROM vendor_verification_documents WHERE id = ANY($1)',
          [vendorVerificationDocIdsToDelete]
        );
        console.log('Deleted vendor_verification_documents for target vendor_profiles');
      }
    }
    
    // 1p: Delete vendor_profiles referencing target users
    if (userIdsToDelete.length > 0) {
      await client.query(
        'DELETE FROM vendor_profiles WHERE user_id = ANY($1)',
        [userIdsToDelete]
      );
      console.log('Deleted vendor_profiles for target users');
    }
    
    // Step 2: Delete events referencing target users (events_organizer_id_fkey)
    // Must delete events BEFORE users due to FK constraint
    var eventsToDeleteIds = [];
    if (userIdsToDelete.length > 0) {
      var { rows: eventsFound } = await client.query(
        'SELECT DISTINCT e.id FROM events e WHERE e.organizer_id = ANY($1)',
        [userIdsToDelete]
      );
      eventsToDeleteIds = eventsFound.map(function(e) { return e.id; });
      console.log('Found ' + eventsToDeleteIds.length + ' events referencing target users (organizer)');
      
      // 1q: Delete event_history referencing events (event_history_event_id_fkey)
      // Must delete event_history BEFORE events due to FK constraint
      var eventHistoryIdsToDelete = [];
      if (eventsToDeleteIds.length > 0) {
        var { rows: eventHistoryFound } = await client.query(
          'SELECT DISTINCT eh.id FROM event_history eh WHERE eh.event_id = ANY($1)',
          [eventsToDeleteIds]
        );
        eventHistoryIdsToDelete = eventHistoryFound.map(function(eh) { return eh.id; });
        console.log('Found ' + eventHistoryIdsToDelete.length + ' event_history records referencing target events');
        
        if (eventHistoryIdsToDelete.length > 0) {
          await client.query(
            'DELETE FROM event_history WHERE event_id = ANY($1)',
            [eventsToDeleteIds]
          );
          console.log('Deleted event_history for target events');
        }
      }
      
      if (eventsToDeleteIds.length > 0) {
        await client.query(
          'DELETE FROM events WHERE id = ANY($1)',
          [eventsToDeleteIds]
        );
        console.log('Deleted events for target users');
      }
    }
    
    // Step 3: Delete user_roles for target users
    if (userIdsToDelete.length > 0) {
      await client.query(
        'DELETE FROM user_roles WHERE user_id = ANY($1)',
        [userIdsToDelete]
      );
      console.log('Deleted user_roles for target users');
    }
    
    // Step 4: Delete audit_logs where actor_id is a target user
    if (userIdsToDelete.length > 0) {
      await client.query(
        'DELETE FROM audit_logs WHERE actor_id = ANY($1)',
        [userIdsToDelete]
      );
      console.log('Deleted audit_logs for target users');
    }
    
    // Step 5: Delete user_sessions for target users
    if (userIdsToDelete.length > 0) {
      await client.query(
        'DELETE FROM user_sessions WHERE user_id = ANY($1)',
        [userIdsToDelete]
      );
      console.log('Deleted user_sessions for target users');
    }
    
    // Step 6: Delete admin_sessions for target users
    if (userIdsToDelete.length > 0) {
      await client.query(
        'DELETE FROM admin_sessions WHERE user_id = ANY($1)',
        [userIdsToDelete]
      );
      console.log('Deleted admin_sessions for target users');
    }
    
    // Step 7: Delete all users except bekele@gmail.com
    var { rows: deleteResult } = await client.query(
      'DELETE FROM users WHERE email != $1 RETURNING id, email, status',
      ['bekele@gmail.com']
    );
    console.log('Deleted ' + (deleteResult.rowCount || 0) + ' users:');
    if (deleteResult.rows) {
      deleteResult.rows.forEach(function(u) {
        console.log('  - ' + u.email + ' (id: ' + u.id + ') | status: ' + u.status);
      });
    }
    
    // Step 8: Ensure bekele@gmail.com has the Admin role
    var { rows: adminRole } = await client.query(
      'SELECT id FROM roles WHERE LOWER(name) = $1 AND is_admin = TRUE AND is_active = TRUE',
      ['admin']
    );
    console.log('Admin role:', adminRole);
    
    var { rows: existingAssignments } = await client.query(
      'SELECT role_id FROM user_roles WHERE user_id = (SELECT id FROM users WHERE email = $1)',
      ['bekele@gmail.com']
    );
    console.log('Existing role assignments for bekele@gmail.com:', existingAssignments);
    
    if (adminRole.length > 0) {
      if (existingAssignments.length === 0) {
        await client.query(
          'INSERT INTO user_roles (user_id, role_id) VALUES ((SELECT id FROM users WHERE email = $1), $2)',
          ['bekele@gmail.com', adminRole[0].id]
        );
        console.log('Assigned Admin role (id: ' + adminRole[0].id + ') to bekele@gmail.com');
      } else {
        var roleIds = existingAssignments.map(function(r) { return r.role_id; });
        var isAdminRole = roleIds.indexOf(adminRole[0].id) >= 0;
        if (!isAdminRole) {
          await client.query(
            'DELETE FROM user_roles WHERE user_id = (SELECT id FROM users WHERE email = $1)',
            ['bekele@gmail.com']
          );
          await client.query(
            'INSERT INTO user_roles (user_id, role_id) VALUES ((SELECT id FROM users WHERE email = $1), $2)',
            ['bekele@gmail.com', adminRole[0].id]
          );
          console.log('Reassigned Admin role (id: ' + adminRole[0].id + ') to bekele@gmail.com');
        } else {
          console.log('bekele@gmail.com already has Admin role - no change needed');
        }
      }
    } else {
      console.error('ERROR: Admin role not found in roles table');
    }
    
    // Step 9: Ensure bekele@gmail.com has active status and email_verified
    await client.query(
      'UPDATE users SET status = $1, email_verified = TRUE WHERE email = $2',
      ['active', 'bekele@gmail.com']
    );
    console.log('Updated bekele@gmail.com: status=active, email_verified=TRUE');
    
    // Step 10: Verify/Update password hash
    var { rows: user } = await client.query(
      'SELECT password_hash FROM users WHERE email = $1',
      ['bekele@gmail.com']
    );
    var existingHash = user[0].password_hash;
    var hashMatch = existingHash.match(/^$2[a$]$(\d+)$/);
    var cost = hashMatch ? parseInt(hashMatch[1]) : 0;
    console.log('Current password hash cost factor: ' + cost);
    
    if (cost < 12) {
      var newHash = await bcrypt.hash('AdminDemo12', 12);
      await client.query(
        'UPDATE users SET password_hash = $1 WHERE email = $2',
        [newHash, 'bekele@gmail.com']
      );
      console.log('Updated password hash with cost factor 12');
    } else {
      console.log('Password hash already has cost factor >= 12 - no change needed');
    }
    
    // Commit
    await client.query('COMMIT');
    console.log('\n=== Database Cleanup Complete ===');
    
    // Verification
    console.log('\n=== Verification ===');
    var { rows: finalUsers } = await client.query(
      'SELECT u.id, u.email, u.status, u.email_verified, r.name AS role_name, r.is_admin, r.is_active FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE u.email = $1',
      ['bekele@gmail.com']
    );
    console.log('bekele@gmail.com final state:', finalUsers[0]);
    
    var { rows: remainingUsers } = await client.query(
      'SELECT email FROM users WHERE email != $1',
      ['bekele@gmail.com']
    );
    console.log('Remaining users: ' + remainingUsers.length);
    if (remainingUsers.length > 0) {
      remainingUsers.forEach(function(u) {
        console.log('  - ' + u.email);
      });
    }
    
    // Check total user count
    var { rows: userCount } = await client.query(
      'SELECT COUNT(*) AS total FROM users'
    );
    console.log('Total users in database: ' + userCount[0].total);
    
    // Check roles
    var { rows: roles } = await client.query(
      'SELECT name, is_active, is_admin FROM roles ORDER BY name'
    );
    console.log('\nRoles state:');
    roles.forEach(function(r) {
      console.log('  ' + r.name + ' | is_admin:' + r.is_admin + ' | is_active:' + r.is_active);
    });
    
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('=== Database Cleanup FAILED ===');
    console.error('Error: ' + error.message);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(function(err) {
  console.error('Fatal error: ' + err);
  process.exit(1);
});
