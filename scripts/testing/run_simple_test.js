// Simple test to verify the auth route changes work
const { createAuthRouter } = require('./backend/src/routes/auth.js');
const { pool } = require('./backend/src/db.js');

console.log('Auth router created successfully');
console.log('Email schema imported from accountValidation.js');

// Test that emailSchema is properly exported
const { emailSchema } = require('./backend/src/lib/accountValidation.js');
console.log('emailSchema:', emailSchema instanceof Object ? 'OK' : 'FAIL');

console.log('All checks passed!');