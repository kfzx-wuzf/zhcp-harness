@echo off
rem DocCli: xlsx/xml/csv tool. Needs JRE 8+; .xls needs POI jars in drivers\.
java -cp "%~dp0toolkit.jar" sftptool.DocCli %*
