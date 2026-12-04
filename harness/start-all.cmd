@echo off
REM start-all.cmd [write|nowrite] - dsh 开发栈一键起(无 jar/JDK,后端一律远程)
REM   后端地址在 env\env.properties 里配 SEM_*_URL
setlocal
set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"

set "WRITE=1"
:parse
if "%~1"=="" goto parsed
if /i "%~1"=="write"   set "WRITE=1"
if /i "%~1"=="nowrite" set "WRITE="
shift
goto parse
:parsed

call "%ROOT%\env\env.cmd" <nul
if errorlevel 1 exit /b 1
if not defined MODEL_BASE_URL exit /b 1
if not defined MODEL_NAME exit /b 1
if not defined MODEL_API_KEY exit /b 1


REM ---- 非 ASCII 路径护栏 + fix-paths 自愈(幂等) ----
if not exist "%ROOT%\runtime\node\node.exe" goto nonode
"%ROOT%\runtime\node\node.exe" "%ROOT%\tools\fix-paths.js" "%ROOT%" >nul 2>&1
if errorlevel 2 (
  echo [x] install path contains non-ASCII chars: %ROOT%
  echo     extract to a pure-ASCII path e.g. D:\semtest then retry
  exit /b 2
)
if errorlevel 1 (
  echo [x] fix-paths failed
  exit /b 1
)
goto envok
:nonode
echo [x] missing %ROOT%\runtime\node\node.exe - package incomplete
exit /b 2
:envok

echo [env] MODEL_BASE_URL=%MODEL_BASE_URL%
echo [env] MODEL_NAME=%MODEL_NAME%
set "PATH=%ROOT%\runtime\node;%PATH%"
set "DSH_HOME=%ROOT%\dsh-home"
set "DEEPSEEK_API_KEY=%MODEL_API_KEY%"
set "LLM_UPSTREAM_URL=%MODEL_BASE_URL%"
if not defined LLM_PROXY_PORT set "LLM_PROXY_PORT=8091"
REM dsh 走本地 SSE 归一化代理,不直连网关(有些网关断流不带 data:[DONE])
set "DEEPSEEK_BASE_URL=http://127.0.0.1:%LLM_PROXY_PORT%/v1"
if defined WRITE set "SHIM_ENABLE_WRITE=1"
set "TESTAGENT_HEAL_ENABLED=true"

REM ---- 0. port precheck: fail fast with clear guidance instead of silent background crash ----
if not defined FILES_PORT set "FILES_PORT=8099"
if not defined FILES_SERVER set "FILES_SERVER=0"
call :portcheck %LLM_PROXY_PORT% llm-proxy || exit /b 3
call :portcheck 8800 case-svc || exit /b 3
call :portcheck 8300 dsh-web || exit /b 3
if "%FILES_SERVER%"=="1" (call :portcheck %FILES_PORT% serve-files || exit /b 3)
goto portsok
:portcheck
netstat -ano | findstr /c:":%~1 " | findstr /i LISTENING >nul
if not errorlevel 1 (
  echo [x] port %~1 already in use - %~2 cannot start
  echo     set a free port in env\env.properties or stop the occupying app, then retry
  exit /b 3
)
exit /b 0
:portsok

if not exist "%ROOT%\logs" mkdir "%ROOT%\logs"

REM ---- 1. case-svc(案例 Excel 服务 :8800,纯 node 本地起) ----
if exist "%ROOT%\case-svc\server.js" (
  start "case-svc-8800" /min cmd /c "node "%ROOT%\case-svc\server.js" 1>"%ROOT%\logs\case-svc.log" 2>&1"
  echo [start] case-svc on :8800
)

REM ---- 2. LLM SSE proxy + MCP shim + serve-files ----
start "llm-proxy-%LLM_PROXY_PORT%" /min cmd /c "node "%ROOT%\tools\llm-proxy.js" 1>"%ROOT%\logs\llm-proxy.log" 2>&1"
echo [start] llm-proxy on :%LLM_PROXY_PORT% -^> %LLM_UPSTREAM_URL%
if exist "%ROOT%\mcp-shim\src\server.js" (
  start "sem-shim-8090" /min cmd /c "node "%ROOT%\mcp-shim\src\server.js" 1>"%ROOT%\logs\shim.log" 2>&1"
  echo [start] mcp-shim on :8090
) else (
  echo [skip] mcp-shim not bundled ^(shim-online^) - served by SEM_MCP_URL=%SEM_MCP_URL%
)
if not defined FILES_SERVER set "FILES_SERVER=0"
if not defined FILES_PORT set "FILES_PORT=8099"
if "%FILES_SERVER%"=="1" (
  start "serve-files-%FILES_PORT%" /min cmd /c "node "%ROOT%\tools\serve-files.js" 1>"%ROOT%\logs\serve-files.log" 2>&1"
  echo [start] serve-files on :%FILES_PORT% root=%ROOT%\workspace
)
echo [note] 后端为远程模式,确认 SEM_META_URL/SEM_DBPROG_URL/SEM_RUNTIME_URL/SEM_AGENT_URL 指向可达后端

REM ---- 3. 就绪等待(远程模式) ----
echo [wait] waiting for dependency ports...
node "%ROOT%\tools\wait-ready.js" --remote || exit /b 1

REM ---- 4. dsh web ----
start "dsh-web-8300" /min cmd /c ""%ROOT%\tools\run-dsh.cmd" "%ROOT%""
echo [start] dsh web on :8300 - waiting for token URL...
node "%ROOT%\tools\wait-url.js" "%ROOT%\logs\dsh.log"
echo.
echo [done] all started. stop-all.cmd to stop everything
endlocal
