@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "ROOT=%CD%"
title dsh-agent stop-all
REM stop-all.cmd - stop ONLY the services started by this package.
REM Kill by listening-port PID: works even when service windows were closed
REM manually (window-title killing cannot see orphans).
REM The standing mcp-shim (:8090) is external/shared infra and the SEM backends
REM (:8080-8085) are remote - neither is started or owned by this package.

call "%ROOT%\env\env.cmd" <nul >nul 2>&1
if not defined LLM_PROXY_PORT set "LLM_PROXY_PORT=8091"
if not defined FILES_PORT set "FILES_PORT=8099"

echo stopping services ...
set "ANY="

for %%P in (8300 8800 %LLM_PROXY_PORT% %FILES_PORT%) do (
  call :kill_port %%P
)

rem zombie dsh processes bound to :8300 that never got to listen
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object {$_.CommandLine -match 'deepseek-harness' -and $_.CommandLine -match '--port 8300'} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1

rem legacy window titles as belt-and-braces
for %%T in (case-svc llm-proxy serve-files dsh-web) do (
  taskkill /f /t /fi "WINDOWTITLE eq %%T*" >nul 2>&1
)

if not defined ANY echo   nothing was running
echo done
endlocal
exit /b 0

rem :kill_port PORT - kill whatever pid listens on the port
:kill_port
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /c:":%~1 " ^| findstr /i "LISTENING"') do (
  taskkill /f /t /pid %%P >nul 2>&1 && (
    echo   stopped pid %%P ^(port %~1^)
    set "ANY=1"
  )
)
exit /b 0
