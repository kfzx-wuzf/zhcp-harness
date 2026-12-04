// dsh-file-download client 半面:文件下载面,分三层注册:
//   file-download       (external) 纯二进制扩展名——本来没有预览,默认=下载卡
//   file-download-text  (external) 纯文本扩展名——内置只有裸文本兜底,
//                                  我们渲染等效文本+顶栏下载钮(GBK 自动识别)
//   file-download-alt   (builtin)  内置已覆盖的扩展名(代码/图片/md/html/pdf),
//                                  不抢默认,只进"打开方式"菜单
// 机制:documentPreviews.register + keyed slot sidebar.right.tab.document。
// bytes-complete 拿到的 content.data(Uint8Array)直接 Blob 落盘;
// /__dl/ 服务端路由作备用直链(超上限加载失败时也可手打 URL)。
window.__ModuleLoader__.load({
	id: "dsh-file-download",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		const react = require("react");
		const h = react.createElement;

		// 纯二进制:内置无预览,下载卡直接当默认
		const EXTS_BIN = [
			"xlsx", "xls", "xlsm", "docx", "doc", "pptx", "ppt",
			"zip", "rar", "7z", "gz", "tgz", "tar", "bz2", "xz", "jar", "war",
			"tiff",
			"mp3", "wav", "ogg", "mp4", "webm", "mov", "avi",
			"sqlite", "sqlite3", "db", "bin", "dat", "pkl", "pickle", "onnx", "pt",
			"parquet", "feather", "avro",
			"exe", "dll", "so", "dylib", "msi", "apk", "dmg", "iso",
			"ttf", "otf", "woff", "woff2", "eot", "class",
		];
		// 纯文本:内置无专属 impl(只走纯文本兜底),我们做"文本+下载钮"
		const EXTS_TEXT = [
			"txt", "csv", "tsv", "log", "out", "err", "diff", "patch",
			"env", "cfg", "conf", "properties", "gitignore", "dockerignore",
			"editorconfig", "lock", "list", "text",
		];
		// 内置已覆盖:alt 只进"打开方式"菜单,不抢默认
		const EXTS_ALT = [
			"md", "markdown", "mdx", "html", "htm", "xhtml", "pdf",
			"png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg",
			"js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts",
			"json", "jsonc", "jsonl", "ndjson", "yaml", "yml", "toml", "ini",
			"xml", "xsd", "xsl", "xslt", "css", "scss", "less", "sql",
			"py", "pyw", "pyi", "java", "go", "rs", "rb", "php", "lua",
			"c", "h", "cc", "cpp", "cxx", "hh", "hpp", "hxx", "cs",
			"kt", "kts", "swift", "sh", "bash", "zsh",
		];

		function pathOf(resourceAddress) {
			const m = /^dsh-resource:\/\/file\/session\/([^/]+)(\/.*)?$/.exec(resourceAddress ?? "");
			if (!m) return null;
			return (m[2] ?? "/").replace(/^\//, "");
		}

		function fmtSize(n) {
			if (n == null) return "";
			if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
			if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
			return n + " B";
		}

		const baseName = (p) => p.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || p;

		function makeSave(path, name, content) {
			const dlHref = "/__dl?p=" + encodeURIComponent(path ?? "");
			return () => {
				const data = content?.data;
				if (!data || !data.length) { window.open(dlHref, "_blank"); return; }
				const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
				const a = document.createElement("a");
				a.href = url; a.download = name; a.click();
				setTimeout(() => URL.revokeObjectURL(url), 30000);
			};
		}

		const btnStyle = {
			fontSize: "13px", fontWeight: 600, padding: "6px 18px",
			borderRadius: "8px", cursor: "pointer", border: "none",
			background: "var(--dsw-alias-brand-primary, #0969da)", color: "#fff",
		};

		// 二进制下载卡
		function DownloadBody({ resourceAddress, content }) {
			const path = pathOf(resourceAddress);
			const name = path ? baseName(path) : "file";
			const size = content?.bytes ?? content?.data?.length;
			const dlHref = "/__dl?p=" + encodeURIComponent(path ?? "");
			const save = makeSave(path, name, content);

			return h("div", {
				style: {
					height: "100%", display: "flex", flexDirection: "column",
					alignItems: "center", justifyContent: "center", gap: "14px",
					color: "var(--dsw-alias-label-primary, #1f2328)", padding: "24px",
				}
			},
				h("div", { style: { fontSize: "40px", lineHeight: 1, opacity: 0.6 } }, "📄"),
				h("div", { style: { fontSize: "15px", fontWeight: 600 } }, name),
				size != null && h("div", {
					style: { fontSize: "12px", color: "var(--dsw-alias-label-tertiary, #6a737d)" }
				}, fmtSize(size)),
				h("div", { style: { fontSize: "12px", color: "var(--dsw-alias-label-tertiary, #6a737d)" } },
					"二进制文件不支持预览"),
				h("button", { type: "button", onClick: save, style: btnStyle }, "下载文件"),
				h("a", {
					href: dlHref, download: name,
					style: { fontSize: "12px", color: "var(--dsw-alias-link, #0969da)" }
				}, "或经服务端直链下载"),
			);
		}

		// 文本下载视图:等效内置纯文本 + 顶栏下载钮。
		// 解码:utf-8 出 � → 按 GBK 重解(中文环境 csv/txt 常是 GBK)
		function decodeText(data) {
			if (!data) return "";
			let s = new TextDecoder("utf-8", { fatal: false }).decode(data);
			if (s.includes("�")) {
				try { s = new TextDecoder("gbk", { fatal: false }).decode(data); } catch { }
			}
			return s;
		}

		function TextDownloadBody({ resourceAddress, content }) {
			const path = pathOf(resourceAddress);
			const name = path ? baseName(path) : "file";
			const size = content?.bytes ?? content?.data?.length;
			const dlHref = "/__dl?p=" + encodeURIComponent(path ?? "");
			const save = makeSave(path, name, content);
			const text = react.useMemo(() => decodeText(content?.data), [content]);

			return h("div", { style: { height: "100%", display: "flex", flexDirection: "column", color: "var(--dsw-alias-label-primary,#1f2328)" } },
				h("div", {
					style: {
						flex: "none", display: "flex", alignItems: "center", gap: "10px",
						padding: "6px 12px", borderBottom: "1px solid var(--dsw-alias-border,#e5e7eb)",
						background: "var(--dsw-alias-surface-secondary,#f6f8fa)", fontSize: "12px",
					}
				},
					h("span", { style: { fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, name),
					size != null && h("span", { style: { color: "var(--dsw-alias-label-tertiary,#6a737d)" } }, fmtSize(size)),
					h("span", { style: { flex: 1 } }),
					h("button", { type: "button", onClick: save, style: { ...btnStyle, padding: "4px 14px", fontSize: "12px" } }, "下载"),
					h("a", { href: dlHref, download: name, style: { fontSize: "12px", color: "var(--dsw-alias-link,#0969da)" } }, "直链"),
				),
				h("pre", {
					style: {
						flex: 1, margin: 0, padding: "10px 14px", overflow: "auto",
						fontFamily: "var(--dsw-font-mono,ui-monospace,Consolas,monospace)",
						fontSize: "12px", lineHeight: 1.6, whiteSpace: "pre",
					}
				}, text),
			);
		}

		const IMPLS = [
			{ id: "file-download", exts: EXTS_BIN, priority: "external", component: DownloadBody },
			{ id: "file-download-text", exts: EXTS_TEXT, priority: "external", component: TextDownloadBody },
			{ id: "file-download-alt", exts: EXTS_ALT, priority: "builtin", component: DownloadBody },
		];

		function apply(ctx) {
			for (const impl of IMPLS) {
				if (ctx.documentPreviews?.register) {
					ctx.effect(() => ctx.documentPreviews.register({
						id: impl.id,
						extensions: impl.exts,
						priority: impl.priority,
						title: () => "下载",
						loading: "bytes-complete",
						wrap: false,
					}));
				}
				ctx.effect(() => ctx.slots.inject("sidebar.right.tab.document", () => ctx.slots.register({
					name: "sidebar.right.tab.document",
					key: impl.id,
				}, impl.component)));
			}
		}
		apply.inject = ["slots", "documentPreviews"];

		exports.apply = apply;
		exports.inject = ["slots", "documentPreviews"];
		return module.exports;
	}
});
