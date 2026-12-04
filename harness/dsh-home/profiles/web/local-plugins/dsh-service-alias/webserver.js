// 镜像内 webserver 提供旧名 webServer;npm 包(client-modules)按新名 httpServer 注入。
function alias(ctx) {
  ctx.provide("httpServer", ctx.webServer);
}
alias.inject = ["webServer"];
export default alias;
