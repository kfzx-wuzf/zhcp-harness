// npm 版 client-modules 提供新名 clientModuleHost;镜像内 client-hmr 按旧名 clientModules 注入。
function alias(ctx) {
  ctx.provide("clientModules", ctx.clientModuleHost);
}
alias.inject = ["clientModuleHost"];
export default alias;
