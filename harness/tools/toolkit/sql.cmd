@echo off
rem SqlCli: universal JDBC sql. Needs JRE 8+; drivers\*.jar auto-load.
java -cp "%~dp0toolkit.jar" sftptool.SqlCli %*
