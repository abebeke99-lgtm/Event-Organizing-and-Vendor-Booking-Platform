$lines = Get-Content C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\test-output.txt
$skipped = ($lines | where { $_ -match 'skip' }).Count
Write-Host "Lines with skip: $skipped"
$failed = ($lines | where { $_ -match 'failureType' }).Count
Write-Host "Lines with failureType: $failed"
# Get unique test names that failed
$failedTests = $lines | where { $_ -match 'not ok \d+ - (.+)$' } | % { $_.Split(' - ')[1] } | Select-Object -Unique
Write-Host "Unique failed test names: $($failedTests.Count)"
$failedTests | Select-Object -First 5 | Write-Host
Write-Host "---"
$failedTests | Select-Object -Last 5 | Write-Host