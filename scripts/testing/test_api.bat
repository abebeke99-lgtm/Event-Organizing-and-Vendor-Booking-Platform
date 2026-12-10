@echo off
setlocal

curl -s -X POST http://127.0.0.1:4000/api/platform/login ^
  -H "Content-Type: application/json" ^
  -d "{\"email\":\"provider-test.eventhub.test\",\"password\":\"ProviderPass12345678\"}" > response.json

type response.json