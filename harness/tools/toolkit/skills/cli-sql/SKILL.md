---
name: cli-sql
description: 数据库直连查改(JDBC)——需要库密码的测开/运维场景;业务查询请优先走 mcp__semantic__* 语义工具。drivers/ 已带 mysql/pg/sqlite/jxl 驱动。
---

# cli-sql(tools/toolkit/sql.sh)

前置只要 `java -version` 能跑(JRE 8+)。

```bash
sh tools/toolkit/sql.sh <别名|URL> q "select ..."    # 查询,TSV 到 stdout
sh tools/toolkit/sql.sh <别名> x "update ..."        # 写操作
sh tools/toolkit/sql.sh <别名> tables|desc <表>      # 元数据
sh tools/toolkit/sql.sh -o json <别名> q "..."       # JSON 输出
sh tools/toolkit/sql.sh <别名> f init.sql            # 跑脚本 / 直接 stdin 喂多行
```

- 连接写 `tools/toolkit/sql-tool.properties` 的 `db.<别名>.*`(密码 `.pwd`=base64)
- 或 URL 直连:`mysql://u:p@h:3306/db`、`sqlite:///文件`
- 查业务数据/语义元数据优先 `mcp__semantic__*`(那边已配好数据源);本工具用于直接对库查改、跨库、无 MCP 数据源的场景
