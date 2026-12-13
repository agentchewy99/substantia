# Downloads the installer of a published GitHub release and installs it silently (per-user), logging the result.
#   powershell -File scripts\install-release.ps1 [-Tag v1.1.0]
param([string]$Tag = '')
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$env:Path = "C:\Users\agent\tools\gh\bin;$env:Path"
$log = Join-Path $root 'release\install-release.log'
New-Item -ItemType Directory -Force (Join-Path $root 'release\download') | Out-Null
"=== install release $Tag $(Get-Date) ===" | Out-File $log -Encoding utf8
$dl = Join-Path $root 'release\download'
Get-ChildItem $dl -Filter *.exe -ErrorAction SilentlyContinue | Remove-Item -Force
$ghArgs = @('release', 'download')
if ($Tag) { $ghArgs += $Tag }
$ghArgs += @('--repo', 'agentchewy99/substantia', '--pattern', 'Substantia-Setup-*.exe', '--dir', $dl, '--clobber')
& gh @ghArgs 2>&1 | Out-File $log -Append -Encoding utf8
$setup = Get-ChildItem $dl -Filter 'Substantia-Setup-*.exe' | Select-Object -First 1
if (-not $setup) { 'download failed' | Out-File $log -Append -Encoding utf8; exit 1 }
"downloaded: $($setup.Name) $([math]::Round($setup.Length/1MB,1)) MB" | Out-File $log -Append -Encoding utf8
try {
  $p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -PassThru -Wait -ErrorAction Stop
  "installer exit code: $($p.ExitCode)" | Out-File $log -Append -Encoding utf8
} catch {
  "installer could not start: $($_.Exception.Message)" | Out-File $log -Append -Encoding utf8
}
$exe = Join-Path $env:LOCALAPPDATA 'Programs\substantia\Substantia.exe'
"installed version: $((Get-Item $exe -ErrorAction SilentlyContinue).VersionInfo.ProductVersion)" | Out-File $log -Append -Encoding utf8
"=== done ===" | Out-File $log -Append -Encoding utf8
