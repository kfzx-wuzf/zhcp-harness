@echo off
call "%~dp0..\env\env.cmd" <nul
set "ROOT=%~dp0.."
set "PATH=%ROOT%\runtime\node;%PATH%"
set "LLM_UPSTREAM_URL=%MODEL_BASE_URL%"
if not defined LLM_PROXY_PORT set "LLM_PROXY_PORT=8091"
start "" /min cmd /c "node "%ROOT%\tools\llm-proxy.js" 1>"%ROOT%\logs\llm-proxy.log" 2>&1"
if exist "%ROOT%\mcp-shim\src\server.js" start "" /min cmd /c "node "%ROOT%\mcp-shim\src\server.js" 1>"%ROOT%\logs\shim.log" 2>&1"
