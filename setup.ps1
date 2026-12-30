#Requires -Version 7.0
[CmdletBinding()]
param(
    [string]$InstallRoot,
    [switch]$Desktop,
    [switch]$NoShortcut,
    [string]$ConfigPath = (Join-Path $env:USERPROFILE '.gemini\config\mcp_config.json')
)
$ErrorActionPreference = 'Stop'
try {
    Write-Host 'Agent One | Windows 安装向导' -ForegroundColor Cyan
    Write-Host '仅安装到当前 Windows 用户。请先登录本机 Antigravity 和 Codex。'
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node) { throw '找不到 Node.js。请安装 Node.js 24 或以上版本后重试。' }
    & $node.Source -e "if (Number(process.versions.node.split('.')[0]) < 24) process.exit(1)"
    if ($LASTEXITCODE) { throw '需要 Node.js 24 或以上版本。' }
    $path = $ConfigPath
    $entry = $null
    if (Test-Path -LiteralPath $path) {
        $entry = (Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable).mcpServers.codex_bridge
    }
    $InstallRoot = & "$PSScriptRoot\Get-BridgeRoot.ps1" -InstallRoot $InstallRoot -ConfigPath $path
    $install = Join-Path $InstallRoot 'bridge'
    Write-Host "程序、任务记录和文件归档将保存在 $InstallRoot"
    $roots = @()
    $codex = ''
    if ($entry -and $entry.args[0] -in @((Join-Path $install 'desktop-proxy.mjs'),(Join-Path $env:LOCALAPPDATA 'AntigravityCodex\bridge\desktop-proxy.mjs'))) {
        $roots = @($entry.args | Select-Object -Skip 4)
        if (Test-Path -LiteralPath $entry.args[2] -PathType Leaf) { $codex = $entry.args[2] }
        Write-Host '将保留原有授权目录。若要缩小范围，请改用 install.ps1 的完整目录列表。'
        $roots | ForEach-Object { Write-Host "  $_" }
    }
    Write-Host '输入要允许 Codex 工作的项目目录。子目录也会包含在内。可将文件夹拖入此窗口。'
    while ($true) {
        $folder = (Read-Host '项目完整路径，每行一个，输入完毕直接回车').Trim().Trim('"', "'")
        if (-not $folder) {
            if ($roots.Count) { break }
            throw '未选择项目，已取消安装。'
        }
        if (-not [IO.Path]::IsPathFullyQualified($folder) -or -not (Test-Path -LiteralPath $folder -PathType Container)) {
            Write-Warning '请指定已存在的文件夹完整路径。'
            continue
        }
        $folder = (Resolve-Path -LiteralPath $folder).Path
        if ($folder -notin $roots) { $roots += $folder }
    }
    $exe = (Read-Host '选填：指定 codex.exe 的完整路径，回车沿用当前设置或自动查找').Trim().Trim('"', "'")
    if ($exe) { $codex = $exe }
    $openByDefault = -not $entry -or (Test-Path -LiteralPath (Join-Path $install 'auto-monitor.flag'))
    $default = if ($openByDefault) { 'Y/n' } else { 'y/N' }
    $choice = (Read-Host "以后新派单时自动打开监看页？[$default]").Trim()
    if ($choice -and $choice -notin @('y','n')) { throw '选项无效，安装已取消。' }
    $auto = if ($choice) { $choice -eq 'y' } else { $openByDefault }
    $both = Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.gemini\bin\agy.exe')
    $both = $both -or [bool](Get-Command agy.exe -CommandType Application -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath (Join-Path $install 'reverse.flag'))
    if ($both) { Write-Host '已检测到双向桥接配置或 agy.exe，将在 Codex 注册 codex_bridges MCP 和指挥技能，支持双向派单。' }
    Write-Host "授权范围：$($roots -join '，')"
    Write-Host "将注册 codex_bridge、/codex_bridges 技能和选择钩子。自动打开监看页：$auto"
    if (-not $both) { Write-Host '未找到 agy.exe。Team 模式可单独调用 Codex，桥接模式可由 Antigravity 指挥 Codex。双向部署请参阅 docs/setup.md。' }
    if ($Desktop) { Write-Host '本次安装包括原生 Windows 桌面端（WebView2），与网页共享同一套界面和状态。' }
    if ((Read-Host '确认安装？[y/N]').Trim() -ne 'y') { Write-Host '已取消。'; exit 0 }
    & (Join-Path $PSScriptRoot 'install.ps1') -WorkspaceRoot $roots -InstallRoot $InstallRoot -CodexExecutable $codex -OpenMonitor:$auto -Bidirectional:$both -ConfigPath $path
    if ($Desktop) {
        & (Join-Path $PSScriptRoot "desktop-host\install-desktop.ps1") -InstallRoot $InstallRoot -Shortcut:(!$NoShortcut)
        Write-Host "桌面 App：$(Join-Path $InstallRoot 'desktop\CodexBridges.exe')" -ForegroundColor Green
    }
    Write-Host '安装完成。可打开 Agent One，选择「Team 模式 → 新建会话」，直接发消息。' -ForegroundColor Green
    Write-Host '桥接模式仍可用。在 Antigravity 新会话中发送以下指令检查连接。'
    Write-Host '/codex_bridges 只用 codex_recent 查询最近 5 条任务，不派新任务。'
    if ($both) { Write-Host '在 Codex 新会话中选择 $codex-bridges，使用 agy_recent 检查连接。' }
    Write-Host '双击 Open-Monitor.cmd 可随时打开本机监看页。'
} catch {
    Write-Host "安装未完成。$($_.Exception.Message)" -ForegroundColor Red
    Write-Host '请查看 docs\troubleshooting.md。'
    exit 1
}
