#!/usr/bin/env bash
# DocCli 文档工具(xlsx/xml/csv)。需要 JRE 8+;.xls 需 drivers/ POI jar。
DIR="$(cd "$(dirname "$0")" && pwd)"
exec java -cp "$DIR/toolkit.jar" sftptool.DocCli "$@"
