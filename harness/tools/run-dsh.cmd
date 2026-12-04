@echo off
REM run-dsh.cmd - internal: launches dsh web with env, logs to logs\dsh.log
set "NO_COLOR=1"
setlocal
set "ROOT=%~1"
set "ENVF=%DSH_ENV_FILE%"
if not defined ENVF set "ENVF=%ROOT%\env\env.properties"
if not exist "%ENVF%" (echo [env] file not found: %ENVF% 1>&2 & exit /b 1)
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENVF%") do (
  if not "%%B"=="" set "%%A=%%B"
)
if not defined MODEL_BASE_URL exit /b 1
if not defined MODEL_NAME exit /b 1
if not defined MODEL_API_KEY exit /b 1
if not defined LLM_PROXY_PORT set "LLM_PROXY_PORT=8091"
"%ROOT%\runtime\node\node.exe" "%ROOT%\tools\fix-paths.js" "%ROOT%"
if errorlevel 1 exit /b 1
set "DSH_HOME=%ROOT%\dsh-home"
set "DEEPSEEK_API_KEY=%MODEL_API_KEY%"
set "DEEPSEEK_BASE_URL=http://127.0.0.1:%LLM_PROXY_PORT%/v1"
"%ROOT%\runtime\dsh\deepseek-harness-sdk-runtime-win-x64.exe" web --port 8300 1>"%ROOT%\logs\dsh.log" 2>&1
endlocal
