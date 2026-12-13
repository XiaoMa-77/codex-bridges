#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string[]] $WorkspaceRoot,
    [string] $CodexExecutable,
    [switch] $OpenMonitor,
    [string] $ConfigPath = (Join-Path $env:USERPROFILE '.gemini\config\mcp_config.json')
)

$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
& $node -e "if (Number(process.versions.node.split('.')[0]) < 24) process.exit(1)"
if ($LASTEXITCODE) { throw 'Node.js 24 or newer is required.' }

if (-not $CodexExecutable) {
    $arch = if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { 'arm64' } else { 'x64' }
    $target = if ($arch -eq 'arm64') { 'aarch64' } else { 'x86_64' }
    $bins = @((Join-Path $env:APPDATA 'npm'))
    $shim = Get-Command codex.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($shim) { $bins = @((Split-Path $shim.Source -Parent)) + $bins }
    $candidates = foreach ($bin in ($bins | Select-Object -Unique)) {
        foreach ($prefix in 'node_modules\@openai\codex\node_modules\@openai', 'node_modules\@openai') {
            foreach ($subdir in 'bin','codex') {
                Join-Path $bin "$prefix\codex-win32-$arch\vendor\$target-pc-windows-msvc\$subdir\codex.exe"
            }
        }
    }
    $CodexExecutable = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $CodexExecutable) {
        $CodexExecutable = (Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    }
    if (-not $CodexExecutable) { throw '未找到 Codex CLI，请先安装或指定原生 codex.exe 的完整路径。' }
}
$codex = (Resolve-Path -LiteralPath $CodexExecutable).Path
if ([IO.Path]::GetExtension($codex) -ne '.exe') { throw 'Set -CodexExecutable to the native codex.exe.' }
& $codex app-server --help | Out-Null
if ($LASTEXITCODE) { throw 'This Codex executable does not support app-server.' }

$projects = @($WorkspaceRoot | ForEach-Object {
    if (-not (Test-Path -LiteralPath $_ -PathType Container)) { throw "Workspace root is not a directory: $_" }
    (Resolve-Path -LiteralPath $_).Path
})
$installPath = Join-Path $env:LOCALAPPDATA 'AntigravityCodex\bridge'
$statePath = Join-Path $env:LOCALAPPDATA 'AntigravityCodex\state'
$bridge = Join-Path $installPath 'bridge.mjs'
$proxy = Join-Path $installPath 'desktop-proxy.mjs'
$config = @{}
if (Test-Path -LiteralPath $ConfigPath -PathType Leaf) {
    $contents = Get-Content -Raw -LiteralPath $ConfigPath
    if ($contents -and $contents.Trim()) { $config = ConvertFrom-Json -InputObject $contents -AsHashtable }
}
if ($config -isnot [System.Collections.IDictionary]) { throw 'Expected a JSON object in the Antigravity MCP config.' }
if (-not $config.Contains('mcpServers')) { $config['mcpServers'] = @{} }
if ($config['mcpServers'] -isnot [System.Collections.IDictionary]) { throw 'Expected mcpServers to be a JSON object.' }
$name = 'codex_bridge'
$previous = $config['mcpServers'][$name]
if ($previous -and $previous.args[0] -notin @($bridge, $proxy)) { throw "The MCP name $name is already in use by another installation." }

$ConfigPath = [IO.Path]::GetFullPath($ConfigPath)
$skillDir = Join-Path (Split-Path -Parent $ConfigPath) 'skills\codex_bridges'
$skillPath = Join-Path $skillDir 'SKILL.md'
$sourceSkill = Join-Path $PSScriptRoot 'codex_bridges\SKILL.md'
$signature = Join-Path $skillDir '.codex-bridge.sha256'
if (Test-Path -LiteralPath $skillPath) {
    $current = (Get-FileHash -LiteralPath $skillPath).Hash
    if ($current -ne (Get-FileHash -LiteralPath $sourceSkill).Hash -and
        (-not (Test-Path -LiteralPath $signature) -or $current -ne (Get-Content -Raw -LiteralPath $signature).Trim())) {
        throw "Preserving an existing custom skill at $skillPath. Resolve the name conflict before installing."
    }
}

$baseDir = Split-Path -Parent $ConfigPath
$hooksPath = Join-Path $baseDir 'hooks.json'
$hooks = @{}
if (Test-Path -LiteralPath $hooksPath) {
    $hooks = Get-Content -Raw -LiteralPath $hooksPath | ConvertFrom-Json -AsHashtable
    if ($hooks -isnot [System.Collections.IDictionary]) { throw 'Expected a JSON object in hooks.json.' }
}
$gate = Join-Path $installPath 'selection.mjs'
$gateName = 'codex-bridges-selection'
$gateCommand = '"{0}" "{1}"' -f $node, $gate
if ($hooks.Contains($gateName) -and $hooks[$gateName].PreToolUse[0].hooks[0].command -ne $gateCommand) {
    throw "Another hook already uses $gateName."
}
$hooks[$gateName] = @{
    enabled = $true
    PreToolUse = @(@{
        matcher = '^mcp_codex_bridge_codex_(send|wait|review|recent|steer|interrupt)$'
        hooks = @(@{ type = 'command'; command = $gateCommand; timeout = 5 })
    })
}

$modules = @('monitor.mjs', 'monitor/view.js', 'selection.mjs', 'app-server.mjs', 'protocol.mjs', 'store.mjs', 'bridge.mjs', 'desktop-proxy.mjs')
foreach ($module in $modules) {
    & $node --check (Join-Path $PSScriptRoot $module)
    if ($LASTEXITCODE) { throw "Invalid runtime module $module" }
}
New-Item -ItemType Directory -Path $installPath, $skillDir -Force | Out-Null
foreach ($module in $modules) {
    if ($module -notlike 'monitor/*') { Copy-Item -LiteralPath (Join-Path $PSScriptRoot $module) -Destination $installPath }
}
$viewer = Join-Path $installPath 'monitor'
New-Item -ItemType Directory -Path $viewer -Force | Out-Null
foreach ($asset in 'index.html', 'style.css', 'view.js', 'antigravity.svg', 'codex.svg', 'LICENSE-lobe-icons.txt') {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot "monitor/$asset") -Destination $viewer
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Open-Monitor.cmd') -Destination $installPath
@{ configPath = $ConfigPath } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $installPath 'monitor-config.json') -Encoding utf8
$flag = Join-Path $installPath 'auto-monitor.flag'
if ($OpenMonitor) {
    Set-Content -LiteralPath $flag -Value 'enabled'
} elseif ($PSBoundParameters.ContainsKey('OpenMonitor') -and (Test-Path -LiteralPath $flag)) {
    Remove-Item -LiteralPath $flag
}
Copy-Item -LiteralPath $sourceSkill -Destination $skillPath
(Get-FileHash -LiteralPath $skillPath).Hash | Set-Content -LiteralPath $signature -Encoding ascii

$tempHooks = "$hooksPath.$([Guid]::NewGuid()).tmp"
try {
    $hooks | ConvertTo-Json -Depth 60 | Set-Content -LiteralPath $tempHooks -Encoding utf8
    if (-not (Test-Path -LiteralPath $hooksPath) -or (Get-FileHash $hooksPath).Hash -ne (Get-FileHash $tempHooks).Hash) {
        [IO.File]::Move($tempHooks, $hooksPath, $true)
    }
} finally {
    if (Test-Path -LiteralPath $tempHooks) { Remove-Item -LiteralPath $tempHooks }
}

# Retire only unchanged files owned by the previous installer.
foreach ($pair in @(
    @{ main = 'rules\codex-supervisor.md'; signature = 'rules\.codex-supervisor.sha256' }
    @{ main = 'skills\codex-lead\SKILL.md'; signature = 'skills\codex-lead\.codex-bridge.sha256' }
)) {
    $prior = Join-Path $baseDir $pair.main
    $stamp = Join-Path $baseDir $pair.signature
    if ((Test-Path -LiteralPath $prior) -and (Test-Path -LiteralPath $stamp)) {
        if ((Get-FileHash -LiteralPath $prior).Hash -eq (Get-Content -LiteralPath $stamp -Raw).Trim()) {
            Remove-Item -LiteralPath $prior, $stamp
        } else {
            Write-Warning "Preserving locally edited file $prior. Check it for legacy delegation rules."
        }
    }
}
$entry = $previous ?? @{}
$entry['command'] = $node
$entry['args'] = @($proxy, $bridge, $codex, $statePath) + $projects
$entry['timeoutSeconds'] ??= 85
$entry['tools'] ??= @{}
foreach ($tool in 'codex_send','codex_wait','codex_recent','codex_review','codex_steer','codex_interrupt') {
    $entry['tools'][$tool] ??= @{ eager = $true }
}
$config['mcpServers'][$name] = $entry
Write-Output "Supervisor skill: $skillPath"
New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($ConfigPath)) -Force | Out-Null
$tempConfig = "$ConfigPath.$([Guid]::NewGuid()).tmp"
try {
    $config | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $tempConfig -Encoding utf8
    if (-not (Test-Path -LiteralPath $ConfigPath) -or (Get-FileHash $ConfigPath).Hash -ne (Get-FileHash $tempConfig).Hash) {
        [IO.File]::Move($tempConfig, $ConfigPath, $true)
    }
} finally {
    if (Test-Path -LiteralPath $tempConfig) { Remove-Item -LiteralPath $tempConfig }
}
Write-Output "Registered $name in $ConfigPath"
Write-Output "Allowed projects: $($projects -join ', ')"
Write-Output "Codex: $codex"
