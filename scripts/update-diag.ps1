# Collects update diagnostics (installed version, app log tail, updater cache) into release\update-diag.log.
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $root 'release\update-diag.log'
$exe = Join-Path $env:LOCALAPPDATA 'Programs\substantia\Substantia.exe'
"installed version: $((Get-Item $exe -ErrorAction SilentlyContinue).VersionInfo.ProductVersion)" | Out-File $out -Encoding utf8
"running: $((Get-Process Substantia -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }) -join ',')" | Out-File $out -Append -Encoding utf8
"--- app log ---" | Out-File $out -Append -Encoding utf8
Get-Content (Join-Path $env:APPDATA 'Substantia\logs\substantia.log') -Tail 25 -ErrorAction SilentlyContinue | Out-File $out -Append -Encoding utf8
"--- updater cache ---" | Out-File $out -Append -Encoding utf8
Get-ChildItem (Join-Path $env:LOCALAPPDATA 'substantia-updater') -Recurse -ErrorAction SilentlyContinue | Select-Object FullName, Length, LastWriteTime | Out-String -Width 250 | Out-File $out -Append -Encoding utf8
"--- code integrity (last 10 min) ---" | Out-File $out -Append -Encoding utf8
Get-WinEvent -LogName 'Microsoft-Windows-CodeIntegrity/Operational' -MaxEvents 30 -ErrorAction SilentlyContinue | Where-Object { $_.TimeCreated -gt (Get-Date).AddMinutes(-10) -and $_.Id -in 3033, 3077 } | ForEach-Object { "$($_.TimeCreated) $($_.Id) $($_.Message.Substring(0, [Math]::Min(260, $_.Message.Length)))" } | Out-File $out -Append -Encoding utf8
