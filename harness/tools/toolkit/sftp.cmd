@echo off
rem SftpCli: SSH tool. Needs JRE 8+.
java -cp "%~dp0toolkit.jar" sftptool.SftpCli %*
