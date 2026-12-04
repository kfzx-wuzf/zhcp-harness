# 语义测试工作台(Vue2 版)开发包

## 技术栈
Vue 2.7 + vue-router 3 + Element UI(已全局注册) + Vite 5

## 快速开始
```bash
npm run dev        # 依赖已随包带上,不用 npm i
# 打开 http://localhost:5173
```

`npm run build` 出 `dist/` 静态产物。

## 结构
```
src/
  api.js          数据通道(shim tool_call / dsh RPC / agent REST)——业务请求都走它
  config.js       运行时配置(api/shim/dsh 三地址,localStorage>query>workbench.json)
  theme.css       设计系统(Linear 系清爽风,改样式从这里的 CSS 变量入手)
  App.vue         壳:侧栏导航
  pages/          对话/测试案例/测试数据/测试证据/测试执行/参数设置
public/
  browser-compat.js  老内核浏览器(奇安信)API 兼容包,页面最先加载
vite.config.js    dev 代理:/mcp→:8090 /agent→:8085 /dshapi→:8399 /api→:8890
```

## 联调后端
本机栈(D:\semtest-lab\stack)起全后代理自动通:
- `stack\start-all.cmd` 一键起(shim/dsh/agent 等)
- 后端不在本机:设环境变量 `SHIM_URL / AGENT_URL / DSH_PROXY_URL / CONSOLE_API` 再 `npm run dev`

## 兼容性红线
- 目标浏览器是老内核 Chromium(奇安信),Vue2 正是为它选的——**别升 Vue3**
- 模板里不能用 `?.` `??`(Vue2 模板解析不了),写 `x && x.y` 或挪 computed
- 新增依赖必须过 browser-compat.js 能兜住的时代(~Chrome 86)
