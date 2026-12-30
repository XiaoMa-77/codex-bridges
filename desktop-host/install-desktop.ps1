#Requires -Version 7.0
[CmdletBinding()]
param([string]$InstallRoot,[switch]$Shortcut)
$ErrorActionPreference='Stop'
if(!$InstallRoot){
    $config=Get-Content -LiteralPath (Join-Path $HOME '.gemini\config\mcp_config.json') -Raw|ConvertFrom-Json
    $InstallRoot=Split-Path -Parent $config.mcpServers.codex_bridge.args[3]
}
$root=(Resolve-Path -LiteralPath $InstallRoot).Path
if([IO.Path]::GetPathRoot($root) -eq [IO.Path]::GetPathRoot($env:SystemRoot) -or !(Test-Path -LiteralPath (Join-Path $root 'bridge\monitor.mjs'))){throw 'Install Agent One on a non-system drive before installing the desktop app.'}
$cache=Join-Path $root 'desktop-sdk'
$desktop=Join-Path $root 'desktop'
New-Item -ItemType Directory -Path $cache,$desktop -Force|Out-Null
$version='1.0.4402.50'
$expected='CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
$pkg=Join-Path $cache "microsoft.web.webview2.$version.nupkg"
if(!(Test-Path -LiteralPath $pkg)){
    Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $pkg
}
if((Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash -ne $expected){throw 'WebView2 SDK checksum mismatch; refusing to build.'}
$framework=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$arch='x64'
if(!(Test-Path -LiteralPath (Join-Path $framework 'csc.exe'))){$framework=Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319';$arch='x86'}
$stage=Join-Path $cache ('build-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage -Force|Out-Null
$zip=[IO.Compression.ZipFile]::OpenRead($pkg)
try{
    foreach($entry in 'lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',"build/native/$arch/WebView2Loader.dll",'LICENSE.txt'){
        $item=$zip.GetEntry($entry)
        if(!$item){throw "Missing SDK file: $entry"}
        [IO.Compression.ZipFileExtensions]::ExtractToFile($item,(Join-Path $stage $item.Name),$false)
    }
}finally{$zip.Dispose()}
$icon=Join-Path $PSScriptRoot '..\src\monitor\brand.ico'
$exe=Join-Path $stage 'CodexBridges.exe'
& (Join-Path $framework 'csc.exe') /nologo /target:winexe "/platform:$arch" /optimize+ "/out:$exe" "/win32manifest:$PSScriptRoot\app.manifest" "/win32icon:$icon" /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.Net.Http.dll /reference:System.Web.Extensions.dll ("/reference:"+(Join-Path $stage 'Microsoft.Web.WebView2.Core.dll')) ("/reference:"+(Join-Path $stage 'Microsoft.Web.WebView2.WinForms.dll')) (Join-Path $PSScriptRoot 'Program.cs')
if($LASTEXITCODE){throw 'Desktop compilation failed.'}
foreach($file in 'CodexBridges.exe','WebView2Loader.dll','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','LICENSE.txt'){
    Copy-Item -LiteralPath (Join-Path $stage $file) -Destination (Join-Path $desktop $file) -Force
}
Copy-Item -LiteralPath $icon -Destination (Join-Path $desktop 'CodexBridges.ico') -Force
if($Shortcut){
    $shell=New-Object -ComObject WScript.Shell
    $shortcutDir=[Environment]::GetFolderPath('Desktop')
    $newShortcut=Join-Path $shortcutDir 'Agent One.lnk'
    $target=Join-Path $desktop 'CodexBridges.exe'
    # Migrate only a shortcut owned by this installation; preserve unrelated links.
    if ((Test-Path -LiteralPath $newShortcut) -and $shell.CreateShortcut($newShortcut).TargetPath -ne $target) {
        throw 'Agent One shortcut already belongs to another application.'
    }
    foreach($oldName in 'AgentBridge One.lnk','Codex Bridges.lnk'){
        $oldShortcut=Join-Path $shortcutDir $oldName
        if ((Test-Path -LiteralPath $oldShortcut) -and !(Test-Path -LiteralPath $newShortcut) -and $shell.CreateShortcut($oldShortcut).TargetPath -eq $target) {
            Move-Item -LiteralPath $oldShortcut -Destination $newShortcut
        }
    }
    $link=$shell.CreateShortcut($newShortcut)
    $link.TargetPath=Join-Path $desktop 'CodexBridges.exe'
    $link.IconLocation=(Join-Path $desktop 'CodexBridges.ico')+',0'
    $link.WorkingDirectory=$desktop
    $link.Save()
}
Write-Output "Desktop application: $(Join-Path $desktop 'CodexBridges.exe')"
