@echo off
rem 包内环境加载器:解析 env\env.properties 到环境变量
rem 覆盖方式: 预设 DSH_ENV_FILE 指向别的 properties 文件
set "ENVF=%DSH_ENV_FILE%"
if not defined ENVF set "ENVF=%~dp0env.properties"
if not exist "%ENVF%" (
  echo [env] file not found: %ENVF%
  echo     copy env\env.properties.example to env\env.properties and fill values
  exit /b 1
)
for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENVF%") do (
  if not "%%B"=="" set "%%A=%%B"
)
exit /b 0
