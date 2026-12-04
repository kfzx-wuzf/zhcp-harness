@echo off
call "%~dp0..\env\env.cmd" <nul
set "ROOT=C:\temp\semwin-full\semtest-windows"
set "DSH_HOME=%ROOT%\dsh-home"
set "DEEPSEEK_API_KEY=%MODEL_API_KEY%"
set "DEEPSEEK_BASE_URL=http://127.0.0.1:8091/v1"
set "TESTAGENT_HEAL_ENABLED=true"
set "PATH=%ROOT%\runtime\node;%PATH%"
"%ROOT%\tools\run-dsh.cmd" "%ROOT%"
