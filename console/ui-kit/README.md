# ui-kit — 共享展示组件库(占位)

约束:console 和 dsh 插件都可能引用这里的组件,但 **dsh 插件运行时用的是宿主
dsh 自己的 React**(`require("react")` 走 ModuleLoader),不能自带 React 实例。

所以本库只允许:
- 纯展示组件(props 进、JSX 出,无内部路由/无外部状态库依赖)
- 不 import 除 react 外的任何运行时依赖(工具函数除外)
- 构建产物必须是 CJS + `external: react`(同 sync-plugins.js 的产出格式)
