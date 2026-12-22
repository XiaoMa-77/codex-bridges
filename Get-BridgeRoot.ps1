#Requires -Version 7.0
param([string]$InstallRoot, [string]$ConfigPath)
$ErrorActionPreference = 'Stop'
$system = [IO.Path]::GetPathRoot($env:SystemRoot)
if (-not $InstallRoot -and (Test-Path -LiteralPath $ConfigPath)) {
    $prior = (Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json -AsHashtable).mcpServers.codex_bridge.args
    if ($prior -and $prior[0] -like '*\bridge\desktop-proxy.mjs') {
        $homeDir = Split-Path (Split-Path $prior[0] -Parent) -Parent
        if (Test-Path -LiteralPath $homeDir) {
            $dir = Get-Item -LiteralPath $homeDir
            $homeDir = $dir.ResolveLinkTarget($true)?.FullName ?? $dir.FullName
            if ([IO.Path]::GetPathRoot($homeDir) -ne $system) { $InstallRoot = $homeDir }
        }
    }
}
if (-not $InstallRoot) {
    $source = [IO.Path]::GetPathRoot($PSScriptRoot)
    $drive = [IO.DriveInfo]::GetDrives() |
        Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady -and $_.Name -ne $system -and $_.DriveFormat -eq 'NTFS' } |
        Sort-Object @{Expression={$_.Name -eq $source};Descending=$true},AvailableFreeSpace -Descending |
        Select-Object -First 1
    if (-not $drive) { throw '没有可用的非系统 NTFS 磁盘。请连接磁盘后再安装。' }
    $InstallRoot = Join-Path $drive.Name "CodexBridges\$env:USERNAME"
}
if (-not [IO.Path]::IsPathFullyQualified($InstallRoot)) { throw 'InstallRoot 必须是绝对路径。' }
$target = [IO.Path]::GetFullPath($InstallRoot)
$volume = [IO.Path]::GetPathRoot($target)
if ($volume -eq $system -or $volume -eq $target -or $volume -notmatch '^[A-Za-z]:\\$') {
    throw '请选择非系统盘上的专用子目录。'
}
return $target
