#!/usr/bin/env bash
# SFTP 命令行版。需要 JRE 8+。
DIR="$(cd "$(dirname "$0")" && pwd)"
exec java -cp "$DIR/toolkit.jar" sftptool.SftpCli "$@"
