# update.ps1 — dsh 离线包增量更新(Windows 版,等价 update.sh)
# 用法:
#   tools\update.ps1 <源> [-Dry] [-NoRestart] [-Force]
#     <源> = http://文件服务地址  或  本地目录(U盘/共享)
#   tools\update.ps1 -Check <源>   只看远端版本
param(
  [string]$Src = "",
  [switch]$Dry, [switch]$NoRestart, [switch]$Force, [switch]$Check
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
if (-not $Src) { Write-Host "用法: tools\update.ps1 <http://源|目录> [-Dry] [-NoRestart] [-Force|-Check]"; exit 2 }
$Src = $Src.TrimEnd('/')

function Fetch($rel, $outFile) {
  if ($Src -match '^https?://') {
    if ($outFile) { Invoke-WebRequest -UseBasicParsing -Uri "$Src/$rel" -OutFile $outFile -TimeoutSec 30 | Out-Null; return }
    return (Invoke-WebRequest -UseBasicParsing -Uri "$Src/$rel" -TimeoutSec 30).Content
  } else {
    $p = Join-Path $Src $rel
    if ($outFile) { Copy-Item $p $outFile -Force; return }
    return [IO.File]::ReadAllText($p)
  }
}

function Get-Ver($mPath) {
  foreach ($l in [IO.File]::ReadAllLines($mPath)) {
    if ($l -match '^#\s*version\s*(.+)$') { return $Matches[1].Trim() }
  }
  return ''
}
function Read-Manifest($mPath) {
  $h = @{}
  foreach ($l in [IO.File]::ReadAllLines($mPath)) {
    if ($l.StartsWith('#') -or $l.Trim() -eq '') { continue }
    $i = $l.IndexOf("`t")
    if ($i -gt 0) { $h[$l.Substring($i + 1)] = $l.Substring(0, $i) }
  }
  return $h
}

$tmp = Join-Path $root '.update-tmp'
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$manNew = Join-Path $tmp 'manifest.new'

Write-Host "[*] 拉取远端 manifest ..."
try { Fetch 'manifest.txt' $manNew } catch {
  Write-Host "[x] 拿不到 manifest.txt ($Src/manifest.txt) : $($_.Exception.Message)"; exit 1 }
$RV = Get-Ver $manNew
$LV = if (Test-Path 'manifest.txt') { Get-Ver 'manifest.txt' } else { '(无)' }
Write-Host "[*] 本地版本: $LV   远端版本: $RV"
if ($Check) { Remove-Item -Recurse -Force $tmp; exit 0 }
if ($RV -eq $LV -and -not $Force) { Write-Host "[=] 已是最新,无事可做"; Remove-Item -Recurse -Force $tmp; exit 0 }

$remote = Read-Manifest $manNew
$local = if (Test-Path 'manifest.txt') { Read-Manifest 'manifest.txt' } else { @{} }
$down = @(); $del = @()
foreach ($p in $remote.Keys) { if (-not $local.ContainsKey($p) -or $local[$p] -ne $remote[$p]) { $down += $p } }
foreach ($p in $local.Keys) { if (-not $remote.ContainsKey($p)) { $del += $p } }
Write-Host "[*] 差异: 更新/新增 $($down.Count) 个文件,删除 $($del.Count) 个"
$down | Select-Object -First 20 | ForEach-Object { Write-Host "    ~ $_" }
if ($down.Count -gt 20) { Write-Host "    ... 共 $($down.Count)" }
$del | Select-Object -First 20 | ForEach-Object { Write-Host "    - $_" }
if ($del.Count -gt 20) { Write-Host "    ... 共 $($del.Count)" }
if ($down.Count -eq 0 -and $del.Count -eq 0) { Write-Host "[=] 内容无差异"; Remove-Item -Recurse -Force $tmp; exit 0 }
if ($Dry) { Write-Host "(dry 不落盘)"; Remove-Item -Recurse -Force $tmp; exit 0 }

Write-Host "[*] 下载并校验 $($down.Count) 个文件 ..."
$i = 0
foreach ($p in $down) {
  $i++
  $stage = Join-Path $tmp ("stage\" + $p)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $stage) | Out-Null
  try { Fetch $p $stage } catch { Write-Host "`n[x] 下载失败: $p"; exit 1 }
  $ah = (Get-FileHash -Algorithm SHA256 $stage).Hash.ToLower()
  if ($ah -ne $remote[$p].ToLower()) { Write-Host "`n[x] 校验不符: $p"; exit 1 }
  if ($i % 50 -eq 0 -or $i -eq $down.Count) { Write-Host "    $i/$($down.Count)" }
}

if (-not $NoRestart -and (Test-Path 'stop-all.cmd')) { Write-Host "[*] 停服务 ..."; cmd /c stop-all.cmd }

$bk = "backup-" + (Get-Date -Format 'yyyyMMdd-HHmmss')
New-Item -ItemType Directory -Force -Path $bk | Out-Null
foreach ($p in @($down) + @($del)) {
  if (Test-Path $p) {
    $bp = Join-Path $bk $p
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $bp) | Out-Null
    Copy-Item $p $bp -Force
  }
}
Write-Host "[*] 备份 -> $bk"

foreach ($p in $down) {
  $dst = Join-Path $root $p
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dst) | Out-Null
  Move-Item (Join-Path $tmp ("stage\" + $p)) $dst -Force
}
foreach ($p in $del) { if (Test-Path $p) { Remove-Item -Force $p } }
Move-Item $manNew (Join-Path $root 'manifest.txt') -Force
Remove-Item -Recurse -Force $tmp
Write-Host "[ok] 更新完成 -> $RV"

if (-not $NoRestart -and (Test-Path 'start-all.cmd')) {
  Write-Host "[*] 重启服务 ..."; cmd /c start-all.cmd
} else { Write-Host "[i] 未重启(-NoRestart 或无启动脚本),请手动重启" }
Write-Host "回滚: 参考 $bk\"
