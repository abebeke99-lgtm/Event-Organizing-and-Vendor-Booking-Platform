param([switch] $Backend only = $false, [switch] $Frontend only = $false)

if ($Backend -or (-not $Frontend)) {
    Write-Host "Running backend tests..." -ForegroundColor Cyan
    $env:NODE_ENV = "test"
    $testResult = & node.exe "node_modules/.bin/jest" --testPathPattern="backend/test" --no-cache 2>&1
    $testResult | Out-File -FilePath "backend_test_output.txt" -Encoding utf8
    Write-Host "Backend test output saved." -ForegroundColor Green
    Write-Host $testResult -ForegroundColor White
}

if ($Frontend -or (-not $Backend)) {
    Write-Host "Running frontend tests..." -ForegroundColor Cyan
    $env:NODE_ENV = "test"
    $testResult = & npx vite test --no-cache 2>&1
    $testResult | Out-File -FilePath "frontend_test_output.txt" -Encoding utf8
    Write-Host "Frontend test output saved." -ForegroundColor Green
    Write-Host $testResult -ForegroundColor White
}
