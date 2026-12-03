Write-Host '=== Verify Password Hash Fix ===' -ForegroundColor Cyan
$response = Invoke-RestMethod -Method Get -Uri 'http://127.0.0.1:4000/api/auth/me'
Write-Host 'Current user me response: ' (ConvertTo-Json $response -Depth 2) -ForegroundColor White
