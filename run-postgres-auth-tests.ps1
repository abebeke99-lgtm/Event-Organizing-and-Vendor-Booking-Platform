param([int] $TestCount = 1)

Write-Host "Running postgresAuth tests (first $TestCount)..." -ForegroundColor Cyan
$env:NODE_ENV = "test"
$backendDir = "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend"
$testResult = & node --test "$backendDir/test/postgresAuth.test.js" --test-concurrency=1 2>&1
$testResult | Out-File -FilePath "$backendDir/postgres_auth_test_output.txt" -Encoding utf8
Write-Host "Test output saved." -ForegroundColor Green
Write-Host $testResult -ForegroundColor White
