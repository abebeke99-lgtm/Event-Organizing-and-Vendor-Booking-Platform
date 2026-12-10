@echo off
setlocal

echo Testing /api/platform/me (no auth)...
curl -s http://127.0.0.1:4000/api/platform/me

echo.
echo.
echo Testing /api/platform/events/mine (requires auth)...
curl -s http://127.0.0.1:4000/api/platform/events/mine

echo.
echo.
echo Testing /api/vendor/services (requires provider)...
curl -s http://127.0.0.1:4000/api/vendor/services

echo.
echo.
echo Testing /api/auth/me (admin)...
curl -s http://127.0.0.1:4000/api/auth/me