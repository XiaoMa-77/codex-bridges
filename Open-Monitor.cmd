@echo off
setlocal
set "CB_VIEW=%~dp0monitor.mjs"
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; try { if (!(Test-Path -LiteralPath (Join-Path (Split-Path -Parent $env:CB_VIEW) 'monitor-config.json'))) { $config=Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $env:USERPROFILE '.gemini\config\mcp_config.json') | ConvertFrom-Json; $env:CB_VIEW=Join-Path (Split-Path -Parent $config.mcpServers.codex_bridge.args[0]) 'monitor.mjs' }; if (!(Test-Path -LiteralPath $env:CB_VIEW -PathType Leaf)) { throw 'Monitor not installed' }; Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList ('\"'+$env:CB_VIEW+'\"') -WindowStyle Hidden } catch { Write-Host 'Please install Agent One first, or run Open-Monitor.cmd from the installed bridge folder.'; exit 1 }"
if errorlevel 1 pause
