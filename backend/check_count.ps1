$lines = Get-Content "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\testrun.txt"
$okCount = 0
$notOkCount = 0
foreach ($line in $lines) {
    if ($line -match '^ok .') { $okCount++ }
    if ($line -match '^not ok') { $notOkCount++ }
}
Write-Host "OK: $okCount, Not OK: $notOkCount"
# Check for adminQuery specifically
$adminQueryOk = ($lines | where { $_ -match 'adminQuery' -and $line -match '^ok' }).Count
$adminQueryNotOk = ($lines | where { $_ -match 'adminQuery' -and $line -match '^not ok' }).Count
Write-Host "adminQuery OK: $adminQueryOk, Not OK: $adminQueryNotOk"