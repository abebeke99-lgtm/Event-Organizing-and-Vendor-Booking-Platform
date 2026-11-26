$lines = Get-Content "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\testrun.txt"
$notOkLines = $lines | where { $_ -match '^not ok' }
Write-Host "Total 'not ok' lines: $($notOkLines.Count)"
# Extract test names
$testNames = $notOkLines | % { $_ -split ' ' }[2] + ' - ' + ($_-split ' - ' | Select-Object -Last 1)
# Just print the raw lines for now
$notOkLines | Write-Host