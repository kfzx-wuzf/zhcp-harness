// dsh-workspace-create client 半面:服务端目录选择器。
// 交互参照 Sonarr FileBrowserModal(久经验证的"浏览器里选服务端目录"模式):
//   顶部可编辑路径输入框 —— 输入时按"父目录+前缀"向 /__dirs 取补全下拉,
//   Enter 导航;列表单击行=进入,首行 "..." 回上级;底部 Cancel / OK
//   (OK 返回输入框当前文本,手工输入路径也能直接确认)。另有 ＋ 新建文件夹。
// 填 sidebar.workspaces.directoryFlow / conversation.hero.workspace.directoryFlow。
window.__ModuleLoader__.load({
	id: "dsh-workspace-create",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		const react = require("react");
		const h = react.createElement;

		const S = {
			overlay: {
				position: "fixed", inset: 0, zIndex: 99999,
				background: "rgba(15,20,30,.4)",
				display: "flex", alignItems: "center", justifyContent: "center",
			},
			card: {
				width: "520px", height: "460px", display: "flex", flexDirection: "column",
				borderRadius: "10px", overflow: "hidden",
				background: "var(--dsw-alias-surface,#fff)",
				boxShadow: "0 12px 40px rgba(0,0,0,.3)",
				fontSize: "13px", color: "var(--dsw-alias-label-primary,#1f2328)",
			},
			bar: {
				position: "relative", display: "flex", alignItems: "center", gap: "6px",
				padding: "10px 12px",
				borderBottom: "1px solid var(--dsw-alias-border,#e5e7eb)",
				background: "var(--dsw-alias-surface-secondary,#f6f8fa)",
			},
			input: {
				flex: 1, fontSize: "12px", padding: "6px 9px", borderRadius: "6px",
				border: "1px solid var(--dsw-alias-border,#d0d7de)", outline: "none",
				fontFamily: "ui-monospace,Consolas,monospace",
				background: "var(--dsw-alias-surface,#fff)", color: "inherit",
			},
			sug: {
				position: "absolute", top: "100%", left: "12px", right: "12px", zIndex: 10,
				maxHeight: "180px", overflowY: "auto",
				background: "var(--dsw-alias-surface,#fff)",
				border: "1px solid var(--dsw-alias-border,#d0d7de)", borderRadius: "6px",
				boxShadow: "0 6px 20px rgba(0,0,0,.18)",
			},
			sugRow: (hi) => ({
				padding: "5px 10px", cursor: "pointer", fontSize: "12px",
				fontFamily: "ui-monospace,Consolas,monospace",
				whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
				background: hi ? "var(--dsw-alias-brand-primary-subtle,#dbeafe)" : "",
			}),
			list: { flex: 1, overflowY: "auto", padding: "4px 0" },
			row: {
				display: "flex", alignItems: "center", gap: "8px",
				padding: "6px 14px", cursor: "pointer", userSelect: "none",
			},
			foot: {
				display: "flex", alignItems: "center", gap: "8px", padding: "10px 12px",
				borderTop: "1px solid var(--dsw-alias-border,#e5e7eb)",
				background: "var(--dsw-alias-surface-secondary,#f6f8fa)",
			},
			btn: (primary) => ({
				fontSize: "13px", padding: "6px 14px", borderRadius: "7px", cursor: "pointer",
				border: primary ? "none" : "1px solid var(--dsw-alias-border,#d0d7de)",
				background: primary ? "var(--dsw-alias-brand-primary,#0969da)" : "var(--dsw-alias-surface,#fff)",
				color: primary ? "#fff" : "inherit",
				fontWeight: primary ? 600 : 400,
			}),
			iconBtn: {
				padding: "5px 9px", borderRadius: "6px", cursor: "pointer", fontSize: "12px",
				border: "1px solid var(--dsw-alias-border,#d0d7de)",
				background: "var(--dsw-alias-surface,#fff)", color: "inherit",
			},
			muted: { color: "var(--dsw-alias-label-tertiary,#6a737d)", fontSize: "12px" },
		};

		function FlowBody(props) {
			const owner = props?.owner ?? props ?? {};
			const [cur, setCur] = react.useState(null);      // 最近成功列出的目录 {path,parent,dirs}
			const [text, setText] = react.useState("");      // 输入框内容(可编辑,=可确认路径)
			const [sug, setSug] = react.useState(null);      // 补全候选 [{name,path}]
			const [hi, setHi] = react.useState(-1);          // 补全高亮下标(↑↓ 键)
			const [err, setErr] = react.useState("");
			const [loading, setLoading] = react.useState(false);
			const [making, setMaking] = react.useState(false);
			const [newName, setNewName] = react.useState("");
			const timer = react.useRef(null);

			// 导航:目标须为已存在目录;拿到 suggest(部分路径)视为路径有误
			const go = (p) => {
				setLoading(true); setErr(""); setSug(null);
				fetch("/__dirs?p=" + encodeURIComponent(p ?? ""))
					.then(r => r.json())
					.then(j => {
						if (j.error || j.mode !== "list") setErr("目录不存在: " + (j.path ?? p));
						else { setCur(j); setText(j.path); }
					})
					.catch(e => setErr(String(e)))
					.finally(() => setLoading(false));
			};

			// 输入补全:不打断浏览状态,仅刷新下拉候选
			const suggest = (q) => {
				if (!q.trim()) { setSug(null); return; }
				fetch("/__dirs?p=" + encodeURIComponent(q))
					.then(r => r.json())
					.then(j => { if (j.dirs) setSug(j.dirs); else setSug(null); })
					.catch(() => { });
			};
			const onType = (v) => {
				setText(v); setHi(-1); setErr("");
				clearTimeout(timer.current);
				timer.current = setTimeout(() => suggest(v), 180);
			};

			react.useEffect(() => { if (owner.open && !cur) go(""); }, [owner.open]);
			if (!owner.open) return null;
			const busy = !!owner.busy || loading;

			const mkdir = () => {
				const name = newName.trim();
				if (!name || !cur) return;
				setErr("");
				fetch("/__mkdir", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ parent: cur.path, name }),
				})
					.then(r => r.json())
					.then(j => {
						if (j.error) setErr(j.error);
						else { setMaking(false); setNewName(""); setText(j.path); go(cur.path); }
					})
					.catch(e => setErr(String(e)));
			};

			const onInputKey = (e) => {
				if (e.key === "Escape") { setSug(null); return; }
				if (e.key === "ArrowDown" && sug?.length) { e.preventDefault(); setHi(i => Math.min(i + 1, sug.length - 1)); return; }
				if (e.key === "ArrowUp" && sug?.length) { e.preventDefault(); setHi(i => Math.max(i - 1, -1)); return; }
				if (e.key === "Enter") {
					e.preventDefault(); setSug(null);
					go(hi >= 0 && sug?.[hi] ? sug[hi].path : text);
				}
			};

			const upPath = cur && cur.parent && cur.parent !== cur.path ? cur.parent : null;

			return h("div", { style: S.overlay, onClick: (e) => { if (e.target === e.currentTarget && !busy) owner.onCancel?.(); } },
				h("div", { style: S.card },
					h("div", { style: { padding: "10px 12px 6px", fontWeight: 600, fontSize: "14px" } }, "选择工作区文件夹"),
					// 地址输入框 + 补全下拉
					h("div", { style: S.bar },
						h("input", {
							style: S.input, value: text, disabled: busy,
							placeholder: "输入或粘贴目录路径…",
							onChange: (e) => onType(e.target.value),
							onKeyDown: onInputKey,
							onFocus: (e) => e.target.select(),
						}),
						h("button", { type: "button", style: S.iconBtn, title: "刷新", disabled: busy || !cur, onClick: () => cur && go(cur.path) }, "⟳"),
						h("button", { type: "button", style: S.iconBtn, title: "新建文件夹", disabled: busy || !cur, onClick: () => { setMaking(v => !v); setNewName(""); } }, "＋"),
						sug?.length ? h("div", { style: S.sug },
							sug.map((d, i) => h("div", {
								key: d.path, style: S.sugRow(i === hi),
								onMouseDown: (e) => { e.preventDefault(); setSug(null); go(d.path); },
								onMouseEnter: () => setHi(i),
							}, "📁 ", d.name)),
						) : null,
					),
					// 新建文件夹行
					making && h("div", { style: { display: "flex", gap: "6px", padding: "6px 12px", borderBottom: "1px solid var(--dsw-alias-border,#e5e7eb)" } },
						h("input", {
							autoFocus: true, value: newName, placeholder: "新文件夹名",
							onChange: (e) => setNewName(e.target.value),
							onKeyDown: (e) => { if (e.key === "Enter") mkdir(); if (e.key === "Escape") setMaking(false); },
							style: S.input,
						}),
						h("button", { type: "button", style: S.iconBtn, onClick: mkdir }, "创建"),
					),
					// 目录列表:首行 "..." 回上级,单击行进入
					h("div", { style: S.list },
						loading && h("div", { style: { padding: "12px", ...S.muted } }, "加载中…"),
						!loading && cur && h(react.Fragment, null,
							upPath && h("div", { style: S.row, onClick: () => !busy && go(upPath) },
								h("span", null, "📁"),
								h("span", { style: { fontWeight: 600 } }, "..."),
							),
							cur.dirs.length === 0 && h("div", { style: { padding: "12px", ...S.muted } }, "(空目录)"),
							cur.dirs.map(d => h("div", {
								key: d.path, style: S.row,
								onClick: () => !busy && go(d.path),
							},
								h("span", null, "📁"),
								h("span", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, d.name),
							)),
						),
					),
					err && h("div", { style: { padding: "4px 12px", color: "#cf222e", fontSize: "12px" } }, err),
					// 底部:当前路径 + Cancel / OK(确认输入框文本,参照 Sonarr currentPath 语义)
					h("div", { style: S.foot },
						h("div", {
							style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "ui-monospace,Consolas,monospace", fontSize: "11px", ...S.muted },
							title: cur?.path ?? "",
						}, cur?.path ?? ""),
						h("button", { type: "button", style: S.btn(false), disabled: busy, onClick: () => owner.onCancel?.() }, "取消"),
						h("button", {
							type: "button", style: S.btn(true), disabled: busy || !text.trim(),
							onClick: () => owner.onPicked?.(text.trim()),
						}, busy ? "处理中…" : "选择此文件夹"),
					),
				),
			);
		}

		function apply(ctx) {
			for (const slot of ["sidebar.workspaces.directoryFlow", "conversation.hero.workspace.directoryFlow"]) {
				ctx.effect(() => ctx.slots.inject(slot, () => ctx.slots.register({
					name: slot,
					key: "dsh-workspace-create",
				}, FlowBody)), "workspace-create: " + slot);
			}
		}
		apply.inject = ["slots"];

		exports.apply = apply;
		exports.inject = ["slots"];
		return module.exports;
	}
});
