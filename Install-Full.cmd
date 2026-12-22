@echo off
setlocal
where.exe pwsh.exe >nul 2>&1
if errorlevel 1 (
  echo PowerShell 7 is required. Install it and open this file again.
  echo https://aka.ms/powershell-release?tag=stable
  pause
  exit /b 1
)
pwsh.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" -Desktop
set "rc=%errorlevel%"
pause
exit /b %rc%
