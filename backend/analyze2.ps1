$lines = Get-Content C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\backend\test-output.txt
$okCount = ($lines | where { $_ -match '^ok' }).Count
$notOkCount = ($lines | where { $_ -match '^not ok' }).Count
$linesBeginningOk = ($lines | where { $_ -like 'ok*' }).Count
$linesBeginningNotOk = ($lines | where { $_ -like 'not ok*' }).Count
Write-Host "Starting with 'ok': $linesBeginningOk"
Write-Host "Starting with 'not ok': $linesBeginningNotOk"
Write-Host "Matching 'ok ': $okCount"
Write-Host "Matching 'not ok': $notOkCount"