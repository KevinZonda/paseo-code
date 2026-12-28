@echo off
setlocal
if not exist "%~dp0dist\paseo-code.mjs" (
  echo Run npm ci and npm run build in the paseo-code directory first.
  exit /b 1
)
node "%~dp0dist\paseo-code.mjs" %*
exit /b %errorlevel%
