# 内网开发规范

给在**内网已部署机器**上干活的 AI 助手/开发者。约束只有一个核心:**你只能写"内网领土"的文件,发行版文件一律只读**——改了下次升级全没。

## 你能碰的(内网领土)

| 位置 | 干什么 |
|---|---|
| `workspace/` | 一切:数据、导出、以及 `svc-routes/*.mjs` 新接口 |
| `dsh-home/skills/<新目录名>/` | 新技能(目录名别和发行版的 cli-doc 等撞) |
| `site/`(站点机) | 页面、`dl/` 里丢发布包 |

## 你碰不得的(发行版领土)

- `dsh-home/profiles/web/cordis.patch.yml`、`web/package.json`
- `local-plugins/`、`node_modules/` 下任何文件(含 `dsh-local-svc/index.js`)
- `start*.sh/cmd`、`stop*.sh/cmd`、`tools/`、`runtime/`、`mcp-shim/`
- 想改这些 = **提需求给外网维护方**,别自己改。

## 干活规则

- **工具一律 python3 仅标准库**,不写 .sh/.cmd/不装依赖/不用 nginx。
  目标机可能只有 python3.4 → 用包内 `python/bin/python3.13`。
- **密钥只进 `env.properties` / `D:\project\env\`**——代码、yml、页面里零硬编码。
- **停服走包内 `stop*.sh/cmd` 或 pidfile**——禁 pkill、禁按端口杀
  (误杀外来服务是已踩过的坑)。
- 起服 `nohup ... &` + `logs/x.log`;要 pidfile 写 `logs/x.pid`。

## 新增接口(挂 :8300)

`workspace/svc-routes/*.mjs`,一个文件一条或多条路由:

```js
export default {
  path: '/api/my-report',          // exact-match
  methods: ['GET'],                 // 可选
  handler: async (req, res, svc) => {
    svc.json(res, 200, { ok: true })  // svc={json,esc,resolveRoot,url}
  },
}
```

- 自动过主站鉴权(未登录 401)+ CORS;数组导出挂多条。
- **重启 dsh web 生效**(插件启动时扫描一次)。

## 已有接口(直接调,别再造)

```
GET  :8300/api/skills        技能列表     GET  :8300/api/tools    工具目录
GET  :8300/api/skill?n=dir   技能详情     GET  :8300/api/tool?n=  工具schema
POST :8300/api/call          {name,args} → 执行工具
GET  :8300/files?p=          workspace 浏览  GET :8300/files/dl?p= 下载
```

前端只认 `:8300`;`:8090`(shim)/`:8091`(proxy)是内部依赖,别直连、别暴露。

## 刷新数据

- 工具目录:`python3 tools/dump-mcp-tools.py http://<shim>:8090/mcp -o site/dl/mcp-tools.json`
- 技能:`GET :8300/api/skills` 实时,无需生成文件。

## 模型不听话时

按序排查,**别先换模型**:① 工具名太长 → 缩短;② 术语不一致 → 统一行话;
③ 缺身份定位 → 加 preset;④ 枚举参数 → 给白名单。最后才换模型。
