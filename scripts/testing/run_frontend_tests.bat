@echo off
cd C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform\frontend
npx vitest run 2>&1 > test_output.txt
echo.
echo === Frontend Test Results ===
type test_output.txt
timeout /t 5 /nobreak > nul