@echo off
setlocal
set "CB_VIEW=%LOCALAPPDATA%\AntigravityCodex\bridge\monitor.mjs"
if not exist "%CB_VIEW%" set "CB_VIEW=%~dp0monitor.mjs"
powershell.exe -NoProfile -NonInteractive -Command "Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList ('\"'+$env:CB_VIEW+'\"') -WindowStyle Hidden"
