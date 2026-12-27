@echo off
setlocal
if not exist "%~dp0dist\paseo-tui.mjs" (
  echo Run npm ci and npm run build in the PaseoTUI directory first.
  exit /b 1
)
node "%~dp0dist\paseo-tui.mjs" %*
exit /b %errorlevel%
