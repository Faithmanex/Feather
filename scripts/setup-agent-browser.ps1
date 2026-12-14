param([string]$Version = '0.45.0')

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..").Path
$targetDir = Join-Path $root 'agent-panel\bin'
$target = Join-Path $targetDir 'agent-browser.exe'
if (Test-Path $target) { return }

$global = Join-Path $env:APPDATA 'npm\node_modules\agent-browser\bin\agent-browser-win32-x64.exe'
if (Test-Path $global) {
    $source = $global
} else {
    $local = Join-Path $root '.tools\agent-browser'
    npm install --prefix $local "agent-browser@$Version" --no-save
    if ($LASTEXITCODE -ne 0) { throw 'Could not install agent-browser.' }
    $source = Join-Path $local 'node_modules\agent-browser\bin\agent-browser-win32-x64.exe'
}
if (-not (Test-Path $source)) { throw "agent-browser executable not found at $source" }
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
Copy-Item -LiteralPath $source -Destination $target
