Write-Host '=== Debug Admin Login ===' -ForegroundColor Cyan

# First, let's check the me endpoint unauthenticated
Write-Host '--- Unauthenticated me endpoint ---' -ForegroundColor White
try {
    $me = Invoke-RestMethod -Method Get -Uri 'http://127.0.0.1:4000/api/auth/me'
    Write-Host 'me result: ' ($me | ConvertTo-Json -Depth 2) -ForegroundColor White
} catch {
    Write-Host 'me error: ' $_.Exception.Message -ForegroundColor Red
}

# Try login now
Write-Host '' -ForegroundColor Cyan
Write-Host '--- Admin Login ---' -ForegroundColor White
try {
    $login = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4000/api/auth/login' -Body '{"email":"admin-fix@eventhub.test","password":"AdminDemo12"}' -ContentType 'application/json'
    Write-Host 'Login success! Status: ' $login.status -ForegroundColor Green
    Write-Host 'Login body: ' (ConvertTo-Json $login -Depth 2) -ForegroundColor White
    if ($login.cookies) {
        Write-Host 'Cookies: ' (ConvertTo-Json $login.cookies -Depth 2) -ForegroundColor Cyan
    }
} catch {
    Write-Host 'Login error: ' $_.Exception.Message -ForegroundColor Red
    if ($_.Exception.Response) {
        Write-Host 'Response status: ' $_.Exception.Response.StatusCode -ForegroundColor Red
        Write-Host 'Response body: ' ($_.Exception.Response.Content | Read-Content) -ForegroundColor Red
    }
}
