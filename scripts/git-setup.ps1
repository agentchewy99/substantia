# One-time setup: connects this folder to github.com/agentchewy99/substantia and pushes the source code.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$env:Path = "C:\Users\agent\tools\git\cmd;C:\Users\agent\tools\gh\bin;$env:Path"
$log = Join-Path $root 'gh-info.txt'
function Write-Log($m) { $m | Out-File $log -Append -Encoding utf8; Write-Host $m }
"=== git setup $(Get-Date) ===" | Out-File $log -Encoding utf8

# Let git use the GitHub CLI sign-in for pushes.
gh auth setup-git
$login = gh api user --jq .login
$id = gh api user --jq .id
Write-Log "login=$login"

if (-not (Test-Path (Join-Path $root '.git'))) { git init -b main | Out-Null }
# Commit identity: GitHub's private no-reply address, so no personal email is published.
git config user.name $login
git config user.email "$id+$login@users.noreply.github.com"
git config core.autocrlf true
$remotes = git remote
if ($remotes -notcontains 'origin') { git remote add origin "https://github.com/$login/substantia.git" }

git add -A
git commit -m "Substantia 1.0.0: desktop PBR texture painting application" | Out-Null
Write-Log ("commit: " + (git log --oneline -1))
git push -u origin main 2>&1 | ForEach-Object { Write-Log "$_" }
Write-Log "push exit: $LASTEXITCODE"
Write-Log ("remote: " + (git ls-remote --heads origin | Out-String))
