Write-Host '=== Admin Login API Test ===' -ForegroundColor Cyan
$response = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:4000/api/auth/login' -Body '{"email":"admin-fix@eventhub.test","password":"AdminDemo12"}' -ContentType 'application/json'
Write-Host 'Login response status: ' $response.status -ForegroundColor Green
Write-Host 'Login response body: ' (ConvertTo-Json $response -Depth 2) -ForegroundColor White
