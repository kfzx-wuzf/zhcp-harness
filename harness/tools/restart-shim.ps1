# restart-shim.ps1 — 重启 prod-run 的 mcp-shim(:8090)，加载 env.properties 最新配置
$Root = 'D:\dsh-agent-smoke\prod-run'
. (Join-Path $Root 'env\env.ps1')
$node = Join-Path $Root 'runtime\node\node.exe'
$proc = Get-NetTCPConnection -LocalPort 8090 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($proc) { Stop-Process -Id $proc.OwningProcess -Force; Start-Sleep -Seconds 2 }
Start-Process $node -ArgumentList '"D:\dsh-agent-smoke\prod-run\mcp-shim\src\server.js"' `
    -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Root 'logs\shim.log') `
    -RedirectStandardError (Join-Path $Root 'logs\shim.err')
Start-Sleep -Seconds 3
try { (Invoke-WebRequest 'http://localhost:8090/healthz' -UseBasicParsing -TimeoutSec 5).Content }
catch { Write-Host "shim not ready: $_" }
