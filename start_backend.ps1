param($WorkDir="C:\Users\user\Pictures\Event-Organizing-and-Vendor-Booking-Platform\backend")

Write-Host "Starting EventHub backend in $WorkDir ..." -ForegroundColor Cyan

# Read the .env file
$envContent = Get-Content "$WorkDir\.env" | Where-Object { $_ -notmatch '^#' -and $_ -notmatch '^$' }
foreach ($line in $envContent) {
    $parts = $line -split '=',
    if ($parts.Length -ge 2) {
        $key = $parts[0].trim()
        $value = $line.Substring($line.IndexOf('=') + 1).trim()
        if ($key) {
            Write-Host "Setting env: $key=$value" -ForegroundColor Gray
            Set-Item env:$key -Value $value -Force
        }
    }
}

// Change to work directory
Set-Location $WorkDir

# Start the dev server
Write-Host "Running: npm run dev" -ForegroundColor White
npm run dev