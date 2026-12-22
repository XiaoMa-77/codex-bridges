@echo off
setlocal
pwsh.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0desktop-host\install-desktop.ps1" -Shortcut
if errorlevel 1 pause
