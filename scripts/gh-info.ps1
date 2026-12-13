# Writes the signed-in GitHub username and the substantia repository details to release\gh-info.txt (no secrets).
$gh = 'C:\Users\agent\tools\gh\bin\gh.exe'
$out = Join-Path (Split-Path $PSScriptRoot -Parent) 'gh-info.txt'
$status = & $gh auth status 2>&1 | Out-String
$login = (& $gh api user --jq .login 2>$null)
$repo = if ($login) { & $gh repo view "$login/substantia" --json name,owner,visibility,isEmpty,defaultBranchRef,url 2>&1 | Out-String } else { 'n/a' }
@"
LOGIN=$login
STATUS:
$($status -replace 'gho_[A-Za-z0-9_]+', 'gho_***')
REPO:
$repo
"@ | Out-File $out -Encoding utf8
