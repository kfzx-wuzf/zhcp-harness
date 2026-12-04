---
name: cli-doc
description: 办公文档读写查——xlsx/xls 表格、docx/pptx/pdf 抽文本、xml/json 查改、文本 diff,零依赖只需 java。读测试案例 Excel、改配置、比对文件时用。
---

# cli-doc($DSH_HOME/../tools/toolkit/doc.*)

前置只要 `java -version` 能跑(JRE 8+)。**写 xls/xlsx/docx 必须走本工具——file_write/edit 只能写文本**。

工具在工作区**外**(安装根 `tools/toolkit/`)——**不要 Glob/ls 找它**,直接用已注入的环境变量 `DSH_HOME`。按所用 shell 整行照抄(`<子命令>` 换成下行命令表里的):

| shell | 调用模板 |
|---|---|
| pwsh | `& "$env:DSH_HOME\..\tools\toolkit\doc.cmd" <子命令>` |
| cmd | `"%DSH_HOME%\..\tools\toolkit\doc.cmd" <子命令>` |
| bash | `bash "$(command -v cygpath >/dev/null && cygpath -u "$DSH_HOME" || echo "$DSH_HOME")/../tools/toolkit/doc.sh" <子命令>` |

子命令表(`<子命令>` 处填入,如 `write in.tsv out.xlsx`):

```
cases.xlsx dump [表]                  # Excel->TSV;-n 行数/--from/--to 切片
write in.tsv out.xlsx                 # TSV/CSV->xlsx(-s 表名);out.xls 老格式
spec.docx / report.pptx / a.pdf       # 抽取文本(stdout)
cfg.xml xpath //v | set //v x         # XML 查改
cfg.json get a.b[0] | set a.b 1       # JSON 查改(a.b[0].c 路径)
diff old.txt new.txt                  # 行级 diff(有差异退出码=1)
```

写 Excel 的流程:file_write 生成 in.tsv(TSV,列以 TAB 分隔)→ 再跑 `write in.tsv out.xlsx`。

- stdout 只出数据(TSV/文本/JSON),日志在 stderr——可直接 `>` 重定向
- 大文件先 `-n`/`--from/--to` 切片,别全量拉
- 若 `DSH_HOME` 为空:说明没经 dsh 启动脚本拉起,改用安装根绝对路径 `<root>/tools/toolkit/doc.cmd`
