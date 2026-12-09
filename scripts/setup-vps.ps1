param([ValidateSet('Check','Apply','Restore')][string]$Mode='Check')
$ErrorActionPreference='Stop'
$state=Join-Path $PSScriptRoot 'vps-settings-backup.json'
$key='HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services'
$names=@('MaxDisconnectionTime','fResetBroken','MaxIdleTime','MaxConnectionTime')
function Read-State {
  $p=Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
  $values=@{}
  foreach($n in $names){$values[$n]=if($p -and $p.PSObject.Properties[$n]){[long]$p.$n}else{$null}}
  return $values
}
if($Mode -eq 'Apply'){
  if(!(Test-Path $state)){
    $before=Read-State
    $sleep=(powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Out-String)
    @{registry=$before;sleepQuery=$sleep} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $state -Encoding UTF8
  }
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -Path $key -Name MaxDisconnectionTime -PropertyType DWord -Value 0 -Force | Out-Null
  New-ItemProperty -Path $key -Name fResetBroken -PropertyType DWord -Value 0 -Force | Out-Null
  powercfg /change standby-timeout-ac 0 | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Failed to disable sleep on AC power.'}
}
if($Mode -eq 'Restore'){
  if(!(Test-Path $state)){throw 'No saved settings found.'}
  $before=Get-Content -LiteralPath $state -Raw | ConvertFrom-Json
  foreach($n in $names){
    $v=$before.registry.$n
    if($null -eq $v){Remove-ItemProperty -Path $key -Name $n -ErrorAction SilentlyContinue}
    else{New-ItemProperty -Path $key -Name $n -PropertyType DWord -Value ([long]$v) -Force | Out-Null}
  }
  $ac=[regex]::Match($before.sleepQuery,'Current AC Power Setting Index:\s*0x([0-9a-fA-F]+)')
  if($ac.Success){powercfg /change standby-timeout-ac ([convert]::ToInt32($ac.Groups[1].Value,16)/60) | Out-Null}
  Remove-Item -LiteralPath $state
}
Write-Host "RDP session policy:"; Read-State | Format-List
Write-Host "WebView2 runtime:"; Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F1E7E2C5-8A6E-4F30-8B4B-0E8247B30F53}' -ErrorAction SilentlyContinue | Select-Object pv
Write-Host 'C-Browser must remain open in the signed-in Windows session. Disconnect Remote Desktop; do not sign out.'
