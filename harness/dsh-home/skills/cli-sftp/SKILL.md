---
name: cli-sftp
description: 远程服务器 SSH/SFTP 运维——上传下载、远程执行命令、多机并发、堡垒机跳转,只需 java,不用装 ssh 客户端。要操作某台服务器时用。
---

# cli-sftp(tools/toolkit/sftp.sh)

前置只要 `java -version` 能跑(JRE 8+)。

```bash
sh tools/toolkit/sftp.sh <主机> test                    # 连通测试
sh tools/toolkit/sftp.sh <主机> exec 'df -h'            # 远程命令(退出码透传)
sh tools/toolkit/sftp.sh <主机> put <本地> <远端>        # 传文件/目录(-r 递归)
sh tools/toolkit/sftp.sh <主机> get <远端> <本地>        # 下载
sh tools/toolkit/sftp.sh <主机> ls|stat|mkdir|mv|rm     # 文件管理
sh tools/toolkit/sftp.sh -P 8 -H hosts.txt exec uptime  # 多机并发
sh tools/toolkit/sftp.sh -J 跳板 <主机> exec ...        # 经堡垒机
sh tools/toolkit/sftp.sh <主机> batch                   # 单连接连续会话(stdin 逐行命令)
```

- 凭证写 `tools/toolkit/sftp-tool.properties`(照 `.example` 填,`host.<IP>.pwd`=base64),配好后命令行不带密码;私钥用 `-i`(建议 RSA)
- stdout 出数据、stderr 出日志,退出码 0/1/2 判成败
- 大文件 put/get 会超过命令默认超时(60~120 秒):调用 bash/pwsh 工具时**必须带 `timeout_ms` 参数**(如 `timeout_ms: 3600000` = 1 小时,按文件大小估);不传会被中途掐断、远端留半截文件
- 传输中断后重传即可,JSch 会覆盖写;`put -r` 目录传输更要把 timeout_ms 放大
