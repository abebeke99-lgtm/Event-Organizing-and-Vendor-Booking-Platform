@echo off
cd C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform\backend
npm test 2>&1 | findstr /i "pass\|fail\|error\|tests\|✓\|✗" > test_output.txt
echo.
echo === Backend Test Results ===
type test_output.txt