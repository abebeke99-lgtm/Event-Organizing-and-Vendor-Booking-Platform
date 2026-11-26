$lines = Get-Content C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\test-output.txt
$okCount = ($lines | where { $_ -match '^ok  ' }).Count
$notOkCount = ($lines | where { $_ -match '^not ok' }).Count
$totalCount = $okCount + $notOkCount
Write-Host "OK: $okCount, Not OK: $notOkCount, Total: $totalCount"