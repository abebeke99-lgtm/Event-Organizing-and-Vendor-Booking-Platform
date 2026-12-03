param([switch] $Wait = $true)

Write-Host "Starting frontend dev server..." -ForegroundColor Cyan
Set-Location "C:\Users\user\Videos\EventHub_Project\Event-Organizing-and-Vendor-Booking-Platform\frontend"
$env:NODE_ENV = "development"
$env:VITE_API_URL = "http://127.0.0.1:4000/api"

$process = Start-Process -FilePath "npx" -ArgumentList "vite", "--host", "127.0.0.1" -NoNewWindow -Wait $false -PassThru
Write-Host "Frontend process started with ID: $($process.Id)" -ForegroundColor Green

if ($Wait) {
    Start-Sleep -Seconds 5
    Write-Host "Frontend should be running now at http://127.0.0.1:5173" -ForegroundColor White
}
