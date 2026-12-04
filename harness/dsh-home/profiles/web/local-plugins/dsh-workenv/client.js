// 测试环境选择器：conversation.input.left 槽注入一个胶囊，
// 读/写 mcp-shim 的 work_env 工具（选择落盘持久化，模型完全看不到环境参数）。
// 走同源 /api/call（dsh-local-svc 服务端转发 SEM_MCP_URL 指向的 shim）——
// 浏览器不再直连 127.0.0.1:8090：远程部署/跨机浏览时观者本机没有 shim 也能用，
// 且永远命中这台 dsh 自己配置的 shim，不会错连到浏览者本机的别的实例。
// 下拉用纯 DOM 自绘（不用 <select> 覆盖层——Edge 133 上 opacity:0 的原生下拉不弹）。
window.__ModuleLoader__.load({
	id: "dsh-workenv",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		let react = require("react");

		const h = react.createElement;

		async function callWorkEnv(env) {
			const args = env ? { env } : {};
			const r = await fetch("/api/call", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ name: "work_env", args })
			});
			const j = await r.json();
			if (!j.ok) throw new Error(typeof j.error === "string" ? j.error : ((j.error && j.error.message) || "api/call failed"));
			const inner = j.result;
			if (!inner || inner.success === false) throw new Error(((inner && inner.code) || "ERR") + ": " + ((inner && inner.message) || "no result"));
			return inner;
		}

		function WorkEnvDock() {
			const [state, setState] = react.useState({ current: "", allowed: [], mode: "", err: null });
			const [open, setOpen] = react.useState(false);
			const rootRef = react.useRef(null);
			const refresh = () => callWorkEnv().then(setState).catch((e) => setState((s) => ({ ...s, err: String(e) })));
			react.useEffect(() => { refresh(); }, []);
			// 点外面关菜单
			react.useEffect(() => {
				if (!open) return;
				const onDoc = (ev) => {
					if (rootRef.current && !rootRef.current.contains(ev.target)) setOpen(false);
				};
				document.addEventListener("mousedown", onDoc);
				return () => document.removeEventListener("mousedown", onDoc);
			}, [open]);
			const pick = (env) => {
				setOpen(false);
				callWorkEnv(env).then(setState).catch((e) => setState((s) => ({ ...s, err: String(e) })));
			};
			const items = state.allowed.length === 0 && state.current ? [state.current] : state.allowed;
			// 与 "default/标准模式" 同款胶囊chip:图标+环境名+暗色下拉箭头
			return h("span", {
				ref: rootRef,
				style: { position: "relative", display: "inline-flex" }
			},
				h("span", {
					onClick: () => setOpen((v) => !v),
					style: {
						display: "inline-flex", alignItems: "center", gap: "4px",
						height: "28px", fontSize: "13px", fontWeight: 500, padding: "0 8px",
						borderRadius: "8px", cursor: "pointer", whiteSpace: "nowrap",
						background: "transparent", userSelect: "none",
						color: "var(--dsw-alias-label-secondary, #81858c)"
					},
					title: state.err ? "work_env 错误: " + state.err : "测试环境（mcp-shim work_env，切换持久化）"
				},
					h("span", { style: { fontSize: "11px", opacity: 0.75 } }, "☁"),
					h("span", null, state.current || "…"),
					state.mode ? h("span", { style: { fontSize: "10px", opacity: 0.45 } }, state.mode) : null,
					h("span", { style: { fontSize: "10px", opacity: 0.6, marginLeft: "1px" } }, "▾")
				),
				open ? h("div", {
					style: {
						position: "absolute", bottom: "100%", left: 0, marginBottom: "4px",
						minWidth: "120px", background: "var(--dsw-alias-bg-primary, #fff)",
						border: "1px solid var(--dsw-alias-border-primary, #d0d7de)",
						borderRadius: "8px", boxShadow: "0 4px 12px rgba(0,0,0,.15)",
						overflow: "hidden", zIndex: 9999
					}
				},
					items.map((e) => h("div", {
						key: e,
						onClick: () => pick(e),
						style: {
							padding: "6px 12px", fontSize: "13px", cursor: "pointer",
							whiteSpace: "nowrap", userSelect: "none",
							color: e === state.current
								? "var(--dsw-alias-label-primary, #1f2328)"
								: "var(--dsw-alias-label-secondary, #57606a)",
							fontWeight: e === state.current ? 600 : 400,
							background: "var(--dsw-alias-bg-primary, #fff)"
						},
						onMouseEnter: (ev) => { ev.currentTarget.style.background = "var(--dsw-alias-bg-hover, #f0f1f3)"; },
						onMouseLeave: (ev) => { ev.currentTarget.style.background = "var(--dsw-alias-bg-primary, #fff)"; }
					}, e))
				) : null
			);
		}

		function apply(ctx) {
			ctx.slots.inject("conversation.input.left", () => ctx.slots.register({
				name: "conversation.input.left",
				id: "workenv",
				order: 30,
				inject: (sessionId) => ({})
			}, WorkEnvDock));
		}

		const inject = ["slots"];
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
