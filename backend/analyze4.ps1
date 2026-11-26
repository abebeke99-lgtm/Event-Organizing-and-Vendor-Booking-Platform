$lines = Get-Content C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\test-output.txt
# Print lines with 'not ok'
$notOkLines = $lines | where { $_ -match '^not ok' }
Write-Host "Number of 'not ok' lines: $($notOkLines.Count)"
$notOkLines | Write-Host