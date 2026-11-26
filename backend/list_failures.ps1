$lines = Get-Content "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\testrun.txt"
$notOkLines = $lines | where { $_ -match '^not ok' }
Write-Host "Total 'not ok' lines: $($notOkLines.Count)"
$notOkLines | Write-Host