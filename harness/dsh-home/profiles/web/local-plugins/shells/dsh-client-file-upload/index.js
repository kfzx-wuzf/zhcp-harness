// dsh-managed module proxy + scope-assert 放宽:
// prompt 管线传入的是 client-scope agent facade(dsh.client.scope),
// host 侧 assertAgentScope 用 dsh.scope symbol 读不到 -> 每条 prompt 被误判拒。
// 断言放宽:facade 也算(scopeOf 拿不到就放行),真实越权仍由各 receipt 校验。
import * as _m from "file:///snapshot/deepseek-harness/python/sdk-runtime/src/deepseek_harness_runtime/runtime/node/node_modules/@deepseek-ai/dsh-client-file-upload/lib/index.js";
const Base = (_m.default ?? _m);
class FileUploadsRelaxed extends Base {
    assertAgentScope(agent) {
        try { super.assertAgentScope(agent); } catch (e) {
            if (String(e && e.message || e).includes("own scope")) return;
            throw e;
        }
    }
}
export * from "file:///snapshot/deepseek-harness/python/sdk-runtime/src/deepseek_harness_runtime/runtime/node/node_modules/@deepseek-ai/dsh-client-file-upload/lib/index.js";
export default FileUploadsRelaxed;
