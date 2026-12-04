# 包内环境加载器(PowerShell):. .\env\env.ps1
$ENVF = if ($env:DSH_ENV_FILE) { $env:DSH_ENV_FILE } else { Join-Path $PSScriptRoot 'env.properties' }
if (-not (Test-Path $ENVF)) { Write-Error "[env] file not found: $ENVF"; return }
Get-Content $ENVF | ForEach-Object {
  if ($_ -match '^\s*#' -or $_ -match '^\s*$') { return }
  if ($_ -match '^\s*([^=]+?)\s*=\s*(.*)$') {
    Set-Item -Path "env:$($Matches[1])" -Value $Matches[2]
  }
}
