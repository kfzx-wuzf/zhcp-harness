#!/usr/bin/env bash
# SqlCli 通用 SQL 命令行。需要 JRE 8+;驱动 jar 放 drivers/ 目录。
DIR="$(cd "$(dirname "$0")" && pwd)"
exec java -cp "$DIR/toolkit.jar" sftptool.SqlCli "$@"
