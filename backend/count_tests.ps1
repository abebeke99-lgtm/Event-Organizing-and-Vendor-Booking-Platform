$lines = Get-Content "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\testrun.txt"
$okCount = ($lines | where { $_ -match '^ok .' }).Count
$notOkCount = ($lines | where { $_ -match '^not ok' }).Count
Write-Host "OK: $okCount, Not OK: $notOkCount, Total: $($okCount + $notOkCount)"