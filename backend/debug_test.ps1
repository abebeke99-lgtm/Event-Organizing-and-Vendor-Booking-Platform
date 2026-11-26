$lines = Get-Content "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\testrun.txt"
# Find lines with complaint history INSERT
$insertLines = $lines | where { $_ -match 'INSERT INTO complaint_history' }
Write-Host "Found $($insertLines.Count) INSERT INTO complaint_history lines:"
$insertLines | Write-Host
# Find lines with UPDATE complaints
$updateLines = $lines | where { $_ -match '^.*UPDATE complaints.*$' }
Write-Host "Found $($updateLines.Count) UPDATE complaints lines:"
$updateLines | Write-Host
# Show context around the failing test
$notOkIndex = $lines | where { $_ -match 'not ok 69' } | Select-Object -Index 0
Write-Host "Failing test starts at line index: $($notOkIndex)"
# Show 50 lines around the failing test
$start = [math]::max(0, $notOkIndex - 10)
$end = [math]::min($lines.Count, $notOkIndex + 50)
$lines[$start..$end] | Write-Host