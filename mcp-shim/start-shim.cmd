@echo off
rem 常驻 mcp-shim 启动。env\ 或同目录 env.properties 填 SEM_*_URL;node 需在 PATH 或同目录 runtime\node。
set "ROOT=%~dp0"
set "ENVF=%ROOT%env.properties"
if not exist "%ENVF%" set "ENVF=%ROOT%env\env.properties"
if exist "%ENVF%" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENVF%") do set "%%A=%%B"
if not exist "%ROOT%\logs" mkdir "%ROOT%\logs"
start "mcp-shim" /min cmd /c "node "%ROOT%\mcp-shim\src\server.js" 1>"%ROOT%\logs\shim.log" 2>&1"
echo [start] mcp-shim -> http://0.0.0.0:%MCP_PORT%
if not defined MCP_PORT echo [note] MCP_PORT 未配置,默认 8090
