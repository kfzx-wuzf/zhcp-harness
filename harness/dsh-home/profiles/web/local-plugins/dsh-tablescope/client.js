// 演示表白名单编辑器：conversation.input.left 槽注入一个胶囊，
// 读/写 mcp-shim 的 table_scope 工具（改写落盘持久化，重启沿用）。
// 直连 shim :8090，浏览器跨域由 shim CORS 头放行（SHIM_CORS_ORIGIN 可收窄）。
// 弹层用纯 DOM 自绘，与 dsh-workenv 同款（Edge 原生 <select> 不弹）。
window.__ModuleLoader__.load({
	id: "dsh-tablescope",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		let react = require("react");

		const SHIM = "http://127.0.0.1:8090/mcp";
		const h = react.createElement;

		async function callTool(name, args) {
			const r = await fetch(SHIM, {
				method: "POST",
				headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" },
				body: JSON.stringify({
					jsonrpc: "2.0", id: Date.now(), method: "tools/call",
					params: { name: "tool_call", arguments: { name, args: args || {} } }
				})
			});
			const text = await r.text();
			const line = text.split("\n").find((l) => l.startsWith("data:"));
			if (!line) throw new Error("no data frame");
			const frame = JSON.parse(line.slice(5));
			const inner = JSON.parse(frame.result.content[0].text);
			if (!inner.success) throw new Error((inner.code || "ERR") + ": " + (inner.message || inner.error || "失败"));
			return inner;
		}
		const getScope = () => callTool("table_scope");
		const setScope = (csv) => callTool("table_scope", { tables: csv });
		const getCatalog = () => callTool("meta_table_lookup");

		function ScopeDock() {
			const [state, setState] = react.useState({ tables: [], restricted: false, err: null });
			const [draft, setDraft] = react.useState("");
			const [catalog, setCatalog] = react.useState([]);
			const [open, setOpen] = react.useState(false);
			const [msg, setMsg] = react.useState("");
			const rootRef = react.useRef(null);
			const refresh = () => getScope().then((s) => {
				setState({ tables: s.tables || [], restricted: !!s.restricted, err: null });
				setDraft((s.tables || []).join(","));
			}).catch((e) => setState((s) => ({ ...s, err: String(e) })));
			react.useEffect(() => { refresh(); }, []);
			react.useEffect(() => {
				if (!open) return;
				const onDoc = (ev) => {
					if (rootRef.current && !rootRef.current.contains(ev.target)) setOpen(false);
				};
				document.addEventListener("mousedown", onDoc);
				// 打开时顺手拉登记表目录（scope 内）做快捷勾选
				getCatalog().then((c) => setCatalog(c.rows || [])).catch(() => {});
				return () => document.removeEventListener("mousedown", onDoc);
			}, [open]);

			const draftList = () => draft.split(",").map((s) => s.trim()).filter(Boolean);
			const toggle = (name) => {
				const set = new Set(draftList().map((s) => s.toLowerCase()));
				const next = set.has(name.toLowerCase())
					? draftList().filter((s) => s.toLowerCase() !== name.toLowerCase())
					: draftList().concat(name);
				setDraft(next.join(","));
			};
			const apply = (csv) => setScope(csv).then((s) => {
				setState({ tables: s.tables || [], restricted: !!s.restricted, err: null });
				setDraft((s.tables || []).join(","));
				setMsg("已保存（落盘持久化，重启沿用）");
			}).catch((e) => setMsg(String(e)));

			const label = state.restricted ? `表:${state.tables.length}` : "表:不限";
			const catName = (r) => r.table_name || r.tableName;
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
					title: state.err ? "table_scope 错误: " + state.err
						: "演示表白名单（mcp-shim table_scope，改写持久化）\n" + (state.tables.join(", ") || "(空=不限)")
				},
					h("span", { style: { fontSize: "11px", opacity: 0.75 } }, "⊞"),
					h("span", null, label),
					h("span", { style: { fontSize: "10px", opacity: 0.6, marginLeft: "1px" } }, "▾")
				),
				open ? h("div", {
					style: {
						position: "absolute", bottom: "100%", left: 0, marginBottom: "4px",
						width: "300px", padding: "8px",
						background: "var(--dsw-alias-bg-primary, #fff)",
						border: "1px solid var(--dsw-alias-border-primary, #d0d7de)",
						borderRadius: "8px", boxShadow: "0 4px 12px rgba(0,0,0,.15)",
						zIndex: 9999
					}
				},
					h("div", { style: { fontSize: "12px", color: "var(--dsw-alias-label-secondary, #57606a)", marginBottom: "4px" } },
						"开放表白名单（逗号分隔，空=不限）"),
					h("input", {
						value: draft,
						onInput: (ev) => setDraft(ev.target.value),
						placeholder: "NASE_CH_NTHCHSUB,biz_order",
						style: {
							width: "100%", boxSizing: "border-box", fontSize: "12px",
							padding: "4px 6px", borderRadius: "6px",
							border: "1px solid var(--dsw-alias-border-primary, #d0d7de)",
							background: "var(--dsw-alias-bg-primary, #fff)",
							color: "var(--dsw-alias-label-primary, #1f2328)"
						}
					}),
					h("div", { style: { display: "flex", gap: "6px", marginTop: "6px" } },
						h("button", {
							onClick: () => apply(draft),
							style: btn("#0969da")
						}, "保存"),
						h("button", {
							onClick: () => apply(""),
							style: btn("#57606a"),
							title: "清空名单=全部表可见（慎用）"
						}, "不限")
					),
					catalog.length ? h("div", { style: { marginTop: "8px" } },
						h("div", { style: { fontSize: "11px", color: "var(--dsw-alias-label-secondary, #57606a)", marginBottom: "4px" } },
							"已登记表（点击加入/移出）"),
						h("div", { style: { display: "flex", flexWrap: "wrap", gap: "4px", maxHeight: "120px", overflowY: "auto" } },
							catalog.map((r) => {
								const name = catName(r);
								const on = draftList().some((s) => s.toLowerCase() === String(name).toLowerCase());
								return h("span", {
									key: name + "/" + (r.schema_name || ""),
									onClick: () => toggle(String(name)),
									title: `${r.datasource_key || ""}/${r.schema_name || ""}`,
									style: {
										fontSize: "11px", padding: "2px 6px", borderRadius: "6px",
										cursor: "pointer", userSelect: "none", whiteSpace: "nowrap",
										border: "1px solid " + (on ? "#0969da" : "var(--dsw-alias-border-primary, #d0d7de)"),
										color: on ? "#0969da" : "var(--dsw-alias-label-secondary, #57606a)",
										fontWeight: on ? 600 : 400
									}
								}, name);
							})
						)
					) : null,
					msg ? h("div", { style: { fontSize: "11px", marginTop: "6px", color: "var(--dsw-alias-label-secondary, #57606a)" } }, msg) : null
				) : null
			);
		}
		const btn = (color) => ({
			fontSize: "12px", padding: "3px 10px", borderRadius: "6px", cursor: "pointer",
			border: "1px solid var(--dsw-alias-border-primary, #d0d7de)",
			background: "transparent", color
		});

		function apply(ctx) {
			ctx.slots.inject("conversation.input.left", () => ctx.slots.register({
				name: "conversation.input.left",
				id: "tablescope",
				order: 31,
				inject: (sessionId) => ({})
			}, ScopeDock));
		}

		const inject = ["slots"];
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
