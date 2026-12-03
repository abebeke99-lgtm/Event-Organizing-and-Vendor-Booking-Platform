param([string] $Browser = 'edge')

Write-Host "Opening $Browser at http://127.0.0.1:5173" -ForegroundColor Cyan
"C:\Program Files\Microsoft\Edge\Application\msedge.exe" "http://127.0.0.1:5173" 2>$null
