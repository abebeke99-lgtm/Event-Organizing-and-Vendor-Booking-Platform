Write-Host '=== Check Database State ===' -ForegroundColor Cyan
$response = Invoke-RestMethod -Method Get -Uri 'http://127.0.0.1:4000/api/auth/me'
Write-Host 'me endpoint (unauthenticated): ' $response -ForegroundColor White

# Try login
Write-Host '' -ForegroundColor Cyan
Write-Host '=== Try Admin Login ===' -ForegroundColor Cyan
try {
    $login = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4000/api/auth/login' -Body '{"email":"admin-fix@eventhub.test","password":"AdminDemo12"}' -ContentType 'application/json'
    Write-Host 'Login success: ' $login -ForegroundColor Green
} catch {
    Write-Host 'Login failed: ' $_.Exception.Message -ForegroundColor Red
}
