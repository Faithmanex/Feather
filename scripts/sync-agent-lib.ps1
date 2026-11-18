# Keep Feather's vendored browser logic identical to browser-cowork/lib.
#
# agent-panel/lib/{page-agent,observe,input}.js are copies of the extension's
# files. Copies drift: the HUD fix that landed in one repo silently did not
# exist in the other. Run this after changing either side, or with -Check to
# fail when they differ.
#
# Deliberately NOT synced: agent-panel/lib/sportsbook.js. That file is Feather's
# knowledge of SportyBet and the SB Fast Bet HUD — the Chrome extension has no
# use for it, and keeping it here is what stops betting-site selectors leaking
# into the shared agent. Do not add it to $files.
param(
  [string]$Source = (Join-Path $PSScriptRoot '..\..\browser-cowork\lib'),
  [switch]$Check
)

$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '..\agent-panel\lib'
$files = 'page-agent.js', 'observe.js', 'input.js'

if (-not (Test-Path $Source)) {
  throw "Source not found: $Source. Point -Source at browser-cowork/lib."
}

$differ = @()
foreach ($file in $files) {
  $from = Join-Path $Source $file
  $to = Join-Path $target $file
  if (-not (Test-Path $from)) { throw "Missing source file: $from" }
  if (-not (Test-Path $to)) { $differ += $file; continue }

  $same = (Get-FileHash $from).Hash -eq (Get-FileHash $to).Hash
  if (-not $same) {
    if ($Check) {
      $differ += $file
    } else {
      Copy-Item $from $to -Force
      Write-Host "copied $file"
    }
  }
}

if ($Check) {
  if ($differ.Count -gt 0) {
    Write-Error "Vendored copies differ from browser-cowork/lib: $($differ -join ', '). Run scripts/sync-agent-lib.ps1."
    exit 1
  }
  Write-Host 'agent-panel/lib is in sync.'
} else {
  Write-Host 'agent-panel/lib updated.'
}
