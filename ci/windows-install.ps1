# windows-install.ps1 OURS OLD : the real installers, silently, on a Windows computer that is thrown away afterwards and
# after windows-order.mjs, so that the folders with messages are there. Ours goes over the old edition as its updater
# would start it, and is removed again: both folders with messages must stay. Then the old one is removed, and what that
# does to Session's folder is told.
param([string]$Ours, [string]$Old)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'only for a computer that is thrown away afterwards' }
$session = "$env:APPDATA\Session\sql\db.sqlite"
$better = "$env:APPDATA\session-but-better\sql\db.sqlite"
function Installed {
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -match '^Session(, but Better)? \d' } | Sort-Object UninstallString -Unique
}
function Remove($entry) {
  $file = ($entry.UninstallString -split '"')[1]
  $folder = Split-Path $file
  # _?= keeps the uninstaller in its place, so that one can wait for it
  Start-Process $file -ArgumentList '/S', "_?=$folder" -Wait
}
# made-up files where windows-order.mjs has not come so far: what the installers do to them is seen all the same
foreach ($file in $session, $better) {
  if (-not (Test-Path $file)) {
    Write-Output "a stand-in for $file"
    New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
    Set-Content $file 'made up'
  }
}
$hash = (Get-FileHash $session).Hash
Start-Process $Old -ArgumentList '/S' -Wait
Write-Output "old edition installed: $((Installed).DisplayName -join ' | ')"
Start-Process $Ours -ArgumentList '--updated', '/S' -Wait
$both = @(Installed)
Write-Output "ours after it: $($both.DisplayName -join ' | ')"
if ($both.Count -ne 2) { throw 'ours does not stand beside the old edition' }
if ((Get-FileHash $session).Hash -ne $hash) { throw 'the installation has changed the messages of Session' }
Remove ($both | Where-Object { $_.DisplayName -like 'Session, but Better*' })
if (-not (Test-Path $better)) { throw 'our uninstaller has removed our messages' }
if ((Get-FileHash $session).Hash -ne $hash) { throw 'our uninstaller has touched the messages of Session' }
Write-Output 'ours removed: both folders with messages are still there'
Remove (Installed | Select-Object -First 1)
Write-Output "old edition removed: the folder of Session is $(if (Test-Path $session) { 'still there' } else { 'GONE, with the messages' })"
if (-not (Test-Path $better)) { throw 'our messages went with the old edition' }
