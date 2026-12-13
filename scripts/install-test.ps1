# Installs the built Substantia installer silently (per-user) and reports what was installed.
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$log = Join-Path $root 'release\install-test.log'
"=== install test $(Get-Date) ===" | Out-File $log -Encoding utf8

$running = Get-Process electron, Substantia -ErrorAction SilentlyContinue
"Running before install: $($running | ForEach-Object { "$($_.ProcessName)#$($_.Id)" })" | Out-File $log -Append -Encoding utf8
# Close a leftover development instance (it would hold the single-instance lock).
$running | Where-Object { $_.Path -like "*substance_3d*" } | Stop-Process -Force -ErrorAction SilentlyContinue

# Remove the earlier test install made under the old product name (TexForge 3D Painter), if present.
$oldUninstaller = Join-Path $env:LOCALAPPDATA 'Programs\TexForge\Uninstall TexForge.exe'
if (Test-Path $oldUninstaller) {
  Get-Process TexForge -ErrorAction SilentlyContinue | Stop-Process -ErrorAction SilentlyContinue
  $u = Start-Process -FilePath $oldUninstaller -ArgumentList '/S', '/currentuser' -PassThru -Wait
  Start-Sleep -Seconds 3
  "Old TexForge uninstall exit code: $($u.ExitCode); still present: $(Test-Path $oldUninstaller)" | Out-File $log -Append -Encoding utf8
}

$setup = (Get-ChildItem (Join-Path $root 'release') -Filter 'Substantia-Setup-*.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
"Installer: $setup" | Out-File $log -Append -Encoding utf8
$p = Start-Process -FilePath $setup -ArgumentList '/S' -PassThru -Wait
"Installer exit code: $($p.ExitCode)" | Out-File $log -Append -Encoding utf8

$installDir = Join-Path $env:LOCALAPPDATA 'Programs\substantia'
"Install dir exists: $(Test-Path $installDir)" | Out-File $log -Append -Encoding utf8
Get-ChildItem $installDir -ErrorAction SilentlyContinue | Select-Object Name, Length | Out-String | Out-File $log -Append -Encoding utf8
$exe = Join-Path $installDir 'Substantia.exe'
if (Test-Path $exe) {
  "Exe machine type:" | Out-File $log -Append -Encoding utf8
  $bytes = [System.IO.File]::ReadAllBytes($exe)[0..1023]
  $pe = [BitConverter]::ToInt32($bytes, 60)
  $machine = [BitConverter]::ToUInt16($bytes, $pe + 4)
  ('0x{0:X4} ({1})' -f $machine, $(if ($machine -eq 0xAA64) { 'ARM64' } elseif ($machine -eq 0x8664) { 'x64' } else { 'other' })) | Out-File $log -Append -Encoding utf8
}
$desktop = [Environment]::GetFolderPath('Desktop')
"Desktop shortcut: $(Test-Path (Join-Path $desktop 'Substantia.lnk'))" | Out-File $log -Append -Encoding utf8
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
"Start menu shortcut: $((Get-ChildItem $startMenu -Recurse -Filter 'Substantia*.lnk' -ErrorAction SilentlyContinue | ForEach-Object FullName) -join ', ')" | Out-File $log -Append -Encoding utf8
$un = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue | Get-ItemProperty | Where-Object DisplayName -like 'Substantia*'
"Uninstall entry: $($un.DisplayName) | $($un.UninstallString)" | Out-File $log -Append -Encoding utf8
"=== done ===" | Out-File $log -Append -Encoding utf8
