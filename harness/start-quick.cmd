@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "ROOT=%CD%"
title dsh-agent quick-start

echo.
echo  ================================================
echo   dsh-agent shim-online - quick start
echo  ================================================
echo.

rem ---------- [1/5] env ----------
echo [1/5] env ...
call "%ROOT%\env\env.cmd" <nul
if errorlevel 1 goto FAIL
if not defined MODEL_BASE_URL goto FAIL_ENV
if not defined MODEL_NAME goto FAIL_ENV
if not defined MODEL_API_KEY goto FAIL_ENV
echo       ok

rem ---------- [2/5] runtime + paths ----------
echo [2/5] runtime ...
if not exist "%ROOT%\runtime\node\node.exe" (
  echo [x] missing runtime\node\node.exe - package incomplete
  goto FAIL
)
set "NODE=%ROOT%\runtime\node\node.exe"
"%NODE%" "%ROOT%\tools\fix-paths.js" "%ROOT%" >nul 2>&1
if errorlevel 2 (
  echo [x] non-ASCII install path: %ROOT%
  echo     extract to a pure-ASCII path e.g. D:\semtest
  goto FAIL
)
if errorlevel 1 (
  echo [x] fix-paths failed
  goto FAIL
)
echo       ok

rem ---------- env exports inherited by services ----------
if not defined LLM_PROXY_PORT set "LLM_PROXY_PORT=8091"
if not defined FILES_PORT set "FILES_PORT=8099"
if not defined FILES_SERVER set "FILES_SERVER=1"
set "PATH=%ROOT%\runtime\node;%PATH%"
set "DSH_HOME=%ROOT%\dsh-home"
set "DEEPSEEK_API_KEY=%MODEL_API_KEY%"
set "DEEPSEEK_BASE_URL=http://127.0.0.1:%LLM_PROXY_PORT%/v1"
set "LLM_UPSTREAM_URL=%MODEL_BASE_URL%"
set "TESTAGENT_HEAL_ENABLED=true"
if /i not "%~1"=="nowrite" set "SHIM_ENABLE_WRITE=1"
if not exist "%ROOT%\logs" mkdir "%ROOT%\logs"

rem ---------- [3/5] services ----------
echo [3/5] services ...

rem case-svc :8800
call :is_busy 8800
if errorlevel 1 (
  if exist "%ROOT%\case-svc\server.js" (
    start "case-svc-8800" /min cmd /c ""%NODE%" "%ROOT%\case-svc\server.js" 1>"%ROOT%\logs\case-svc.log" 2>&1"
    echo       start case-svc :8800
  ) else (
    echo       skip case-svc ^(not bundled^)
  )
) else (
  echo       already up :8800 case-svc
)

rem llm-proxy
call :is_busy %LLM_PROXY_PORT%
if errorlevel 1 (
  start "llm-proxy-%LLM_PROXY_PORT%" /min cmd /c ""%NODE%" "%ROOT%\tools\llm-proxy.js" 1>"%ROOT%\logs\llm-proxy.log" 2>&1"
  echo       start llm-proxy :%LLM_PROXY_PORT%
) else (
  echo       already up :%LLM_PROXY_PORT% llm-proxy
)

rem serve-files
if "%FILES_SERVER%"=="1" (
  call :is_busy %FILES_PORT%
  if errorlevel 1 (
    start "serve-files-%FILES_PORT%" /min cmd /c ""%NODE%" "%ROOT%\tools\serve-files.js" 1>"%ROOT%\logs\serve-files.log" 2>&1"
    echo       start serve-files :%FILES_PORT%
  ) else (
    echo       already up :%FILES_PORT% serve-files
  )
)

rem ---------- dsh web :8300 - truth = HTTP probe only ----------
rem (process existence is NOT proof: other instances share the exe image name)
call :http_ok
if errorlevel 1 goto DSH_START
echo       dsh already serving on :8300 - opening page
goto DSH_WAIT

:DSH_START
rem clear broken owners of :8300 and zombie dsh processes bound to this port
call :kill_port 8300
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object {$_.CommandLine -match 'deepseek-harness' -and $_.CommandLine -match '--port 8300'} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
start "dsh-web-8300" /min cmd /c ""%ROOT%\tools\run-dsh.cmd" "%ROOT%""
echo       start dsh web :8300

:DSH_WAIT
echo [4/5] waiting for dsh page ...
echo       first boot takes about 30-60 seconds, please wait
echo.
"%NODE%" "%ROOT%\tools\wait-url.js" "%ROOT%\logs\dsh.log"
if errorlevel 1 (
  echo [x] dsh did not print token URL within 120s
  echo     check logs\dsh.log for the real error
  goto FAIL
)

rem ---------- [5/5] done ----------
echo.
echo  ================================================
echo   ALL STARTED - your browser should open by itself
echo   if not, copy the token URL from logs\dsh.log
echo   this window can be closed anytime - services keep running
echo   stop everything: stop-all.cmd
echo  ================================================
echo.
pause
endlocal
exit /b 0

:FAIL_ENV
echo [x] env\env.properties missing required keys
echo     must fill: MODEL_BASE_URL MODEL_NAME MODEL_API_KEY
goto FAIL

:FAIL
echo.
echo  ================================================
echo   START FAILED - read the [x] lines above
echo   per-service logs are in: %ROOT%\logs\
echo  ================================================
echo.
pause
endlocal
exit /b 1

rem :is_busy PORT - errorlevel 0 = busy(listening), 1 = free
:is_busy
netstat -ano | findstr /c:":%~1 " | findstr /i "LISTENING" >nul
if errorlevel 1 exit /b 1
exit /b 0

rem :http_ok - errorlevel 0 = dsh answers http on :8300, 1 = not serving
:http_ok
"%NODE%" -e "require('http').get('http://127.0.0.1:8300/',function(r){process.exit(0)}).on('error',function(){process.exit(1)}).setTimeout(2500,function(){process.exit(1)})" >nul 2>&1
if errorlevel 1 exit /b 1
exit /b 0

rem :kill_port PORT - kill whatever pid listens on the port
:kill_port
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /c:":%~1 " ^| findstr /i "LISTENING"') do (
  taskkill /f /t /pid %%P >nul 2>&1
)
exit /b 0
