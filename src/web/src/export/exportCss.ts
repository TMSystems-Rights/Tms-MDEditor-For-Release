/**
 * 書き出し HTML に埋め込むスタイル
 * 画面の CSS ファイルは読まず、この文字列だけで文書の見た目を完結させる
 * @file
 */

/**
 * 書き出しのライトテーマ変数
 * 色とフォントの基準で、ダーク指定のときはこの後にダーク用を重ねる
 */
export const EXPORT_THEME_LIGHT_CSS = `
.tms-mde-export-root {
	--tms-bg: #f5f5f5;
	--tms-fg: #1a1a1a;
	--tms-accent: #2563eb;
	--tms-mde-color-bg: #ffffff;
	--tms-mde-color-surface: #ffffff;
	--tms-mde-color-border: #c8c8c8;
	--tms-mde-color-text: #1a1a1a;
	--tms-mde-color-text-muted: #555555;
	--tms-mde-color-syntax-keyword: #7c3aed;
	--tms-mde-color-syntax-atom: #2563eb;
	--tms-mde-color-syntax-number: #0f766e;
	--tms-mde-color-syntax-string: #b91c1c;
	--tms-mde-color-syntax-regexp: #c2410c;
	--tms-mde-color-syntax-comment: #6b7280;
	--tms-mde-color-syntax-variable: #1d4ed8;
	--tms-mde-color-syntax-type: #0f766e;
	--tms-mde-color-syntax-property: #0369a1;
	--tms-mde-color-syntax-invalid: #dc2626;
	--tms-mde-color-code-bg: #eef2f6;
	--tms-mde-color-primary: #2563eb;
	--tms-mde-color-link: #0284c7;
	--tms-mde-color-heading: #111827;
	--tms-mde-color-highlight-bg: rgba(250, 204, 21, 0.4);
	--tms-mde-color-error: #b91c1c;
	--tms-mde-color-table-row-success-bg: rgba(22, 101, 52, 0.13);
	--tms-mde-color-table-row-success-accent: #2f9e63;
	--tms-mde-color-table-row-warn-bg: rgba(161, 98, 7, 0.14);
	--tms-mde-color-table-row-warn-accent: #c58a24;
	--tms-mde-color-table-row-error-bg: rgba(185, 28, 28, 0.13);
	--tms-mde-color-table-row-error-accent: #dc4c4c;
	--tms-mde-color-table-row-info-bg: rgba(14, 116, 144, 0.13);
	--tms-mde-color-table-row-info-accent: #3192c2;
	--tms-mde-font-family: "Segoe UI", "Meiryo", sans-serif;
	--tms-mde-font-mono: Consolas, "Cascadia Mono", "Meiryo UI", monospace;
	color-scheme: light;
}
`;

/**
 * 書き出しのダークテーマ変数
 * ライト用の後に重ね、`.tms-mde-theme-dark` のときだけ色を差し替える
 */
export const EXPORT_THEME_DARK_CSS = `
.tms-mde-export-root.tms-mde-theme-dark {
	--tms-bg: #1e1e1e;
	--tms-fg: #f0f0f0;
	--tms-accent: #3b82f6;
	--tms-mde-color-bg: #1e1e1e;
	--tms-mde-color-surface: #2d2d2d;
	--tms-mde-color-border: #5a5a5a;
	--tms-mde-color-text: #f0f0f0;
	--tms-mde-color-text-muted: #bcbcbc;
	--tms-mde-color-syntax-keyword: #c4b5fd;
	--tms-mde-color-syntax-atom: #93c5fd;
	--tms-mde-color-syntax-number: #5eead4;
	--tms-mde-color-syntax-string: #fca5a5;
	--tms-mde-color-syntax-regexp: #fdba74;
	--tms-mde-color-syntax-comment: #9ca3af;
	--tms-mde-color-syntax-variable: #93c5fd;
	--tms-mde-color-syntax-type: #6ee7b7;
	--tms-mde-color-syntax-property: #7dd3fc;
	--tms-mde-color-syntax-invalid: #f87171;
	--tms-mde-color-code-bg: #343e5d;
	--tms-mde-color-primary: #3b82f6;
	--tms-mde-color-link: #38bdf8;
	--tms-mde-color-heading: #f8fafc;
	--tms-mde-color-highlight-bg: rgba(250, 204, 21, 0.28);
	--tms-mde-color-error: #fca5a5;
	--tms-mde-color-table-row-success-bg: rgba(13, 43, 31, 0.56);
	--tms-mde-color-table-row-success-accent: #4cc38a;
	--tms-mde-color-table-row-warn-bg: rgba(47, 37, 8, 0.56);
	--tms-mde-color-table-row-warn-accent: #f0b84a;
	--tms-mde-color-table-row-error-bg: rgba(39, 8, 8, 0.56);
	--tms-mde-color-table-row-error-accent: #fd5c5c;
	--tms-mde-color-table-row-info-bg: rgba(11, 34, 51, 0.56);
	--tms-mde-color-table-row-info-accent: #5aa7e8;
	color-scheme: dark;
}
`;

/**
 * 書き出し本文のレイアウト
 * 見出し、表、画像、コードなど、ライブプレビューに近い見た目の規則を持つ。実行中には変えない
 */
export const EXPORT_PREVIEW_CSS = `
.tms-mde-export-root {
	margin: 0;
	background: var(--tms-mde-color-bg);
	color: var(--tms-mde-color-text);
	font-family: var(--tms-mde-font-family);
}
/* 本文はブラウザの表示領域へ追従し、固定幅で表を押しつぶさない */
.tms-mde-export {
	box-sizing: border-box;
	width: 100%;
	margin: 0;
	padding: 2rem 1.5rem 3rem;
	line-height: 1.65;
}
.tms-mde-export p {
	margin: 0;
}
.tms-mde-export .cm-md-blank {
	margin: 0;
	min-height: 1.65em;
}
.tms-mde-export h1, .tms-mde-export h2, .tms-mde-export h3,
.tms-mde-export h4, .tms-mde-export h5, .tms-mde-export h6 {
	margin: 0;
	scroll-margin-top: 1rem;
	font-size: inherit;
	font-weight: inherit;
}
.tms-mde-export-heading-fold {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	width: 1.35em;
	height: 1.35em;
	margin: 0 0.2em 0 0;
	padding: 0;
	border: 0;
	border-radius: 3px;
	background: transparent;
	color: var(--tms-mde-color-text-muted);
	font: inherit;
	font-size: 0.6em;
	line-height: 1;
	vertical-align: 0.15em;
	cursor: pointer;
}
.tms-mde-export-heading-fold:hover,
.tms-mde-export-heading-fold:focus-visible {
	background: color-mix(in srgb, var(--tms-mde-color-primary) 14%, transparent);
	color: var(--tms-mde-color-primary);
}
.tms-mde-export-heading-fold-hidden {
	display: none !important;
}
.tms-mde-export h1, .tms-mde-export .cm-md-h1 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 1.75em; line-height: 1.25; }
.tms-mde-export h2, .tms-mde-export .cm-md-h2 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 1.5em; line-height: 1.3; }
.tms-mde-export h3, .tms-mde-export .cm-md-h3 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 1.25em; line-height: 1.35; }
.tms-mde-export h4, .tms-mde-export .cm-md-h4 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 1.1em; }
.tms-mde-export h5, .tms-mde-export .cm-md-h5 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 1em; }
.tms-mde-export h6, .tms-mde-export .cm-md-h6 { color: var(--tms-mde-color-heading); font-weight: 700; font-size: 0.95em; }
.tms-mde-export .cm-md-em { font-style: italic; }
.tms-mde-export .cm-md-strong { font-weight: 700; }
.tms-mde-export .cm-md-strike { text-decoration: line-through; }
.tms-mde-export .cm-md-highlight { border-radius: 2px; background: var(--tms-mde-color-highlight-bg); }
.tms-mde-export .cm-md-code { padding: 0 0.2em; border-radius: 3px; background: var(--tms-mde-color-code-bg); font-family: var(--tms-mde-font-mono); }
.tms-mde-export .cm-md-link { color: var(--tms-mde-color-link); text-decoration: none; }
.tms-mde-export .cm-md-wikilink { color: var(--tms-mde-color-primary); text-decoration: underline; }
.tms-mde-export .tms-underline { text-decoration: underline; text-underline-offset: 0.15em; }
.tms-mde-export blockquote, .tms-mde-export .cm-md-blockquote {
	margin: 0.6em 0;
	padding-left: 0.75em;
	border-left: 3px solid var(--tms-mde-color-primary);
}
.tms-mde-export .cm-md-callout {
	--tms-mde-callout-rgb: 8, 109, 221;
	--tms-mde-callout-accent: rgb(var(--tms-mde-callout-rgb));
	--tms-mde-callout-bg: rgba(var(--tms-mde-callout-rgb), 0.15);
	margin: 0.75em 0;
	padding: 0.15em 0.6em 0.15em 0.75em;
	border-left: 4px solid var(--tms-mde-callout-accent);
	background: rgba(var(--tms-mde-callout-rgb), 0.08);
}
.tms-mde-export .cm-md-callout-note { --tms-mde-callout-rgb: 8, 109, 221; }
.tms-mde-export .cm-md-callout-info { --tms-mde-callout-rgb: 8, 109, 221; }
.tms-mde-export .cm-md-callout-tip { --tms-mde-callout-rgb: 0, 191, 165; }
.tms-mde-export .cm-md-callout-warning { --tms-mde-callout-rgb: 236, 117, 0; }
.tms-mde-export .cm-md-callout-danger { --tms-mde-callout-rgb: 233, 49, 71; }
.tms-mde-export .cm-md-callout-quote { --tms-mde-callout-rgb: 158, 158, 158; }
.tms-mde-export .cm-md-callout-title {
	margin: 0 0 0.35em;
	padding: 0.2em 0;
	background: var(--tms-mde-callout-bg);
	font-weight: 600;
	color: var(--tms-mde-callout-accent);
}
.tms-mde-export hr { border: 0; border-top: 1px solid var(--tms-mde-color-border); }
.tms-mde-export pre, .tms-mde-export .cm-md-fenced-code {
	margin: 0.75em 0;
	padding: 0.75em 1em;
	overflow: auto;
	background: var(--tms-mde-color-code-bg);
	font-family: var(--tms-mde-font-mono);
	font-size: 0.92em;
	white-space: pre;
}
.tms-mde-export .cm-md-syntax-keyword { color: var(--tms-mde-color-syntax-keyword); }
.tms-mde-export .cm-md-syntax-atom { color: var(--tms-mde-color-syntax-atom); }
.tms-mde-export .cm-md-syntax-number { color: var(--tms-mde-color-syntax-number); }
.tms-mde-export .cm-md-syntax-string { color: var(--tms-mde-color-syntax-string); }
.tms-mde-export .cm-md-syntax-regexp { color: var(--tms-mde-color-syntax-regexp); }
.tms-mde-export .cm-md-syntax-comment { color: var(--tms-mde-color-syntax-comment); }
.tms-mde-export .cm-md-syntax-variable { color: var(--tms-mde-color-syntax-variable); }
.tms-mde-export .cm-md-syntax-type { color: var(--tms-mde-color-syntax-type); }
.tms-mde-export .cm-md-syntax-property { color: var(--tms-mde-color-syntax-property); }
.tms-mde-export .cm-md-syntax-invalid { color: var(--tms-mde-color-syntax-invalid); }
/* 保存済みの列幅を保ち、表示領域を超えた分はラッパー内で横スクロールする */
.tms-mde-export .cm-md-table-wrap, .tms-mde-export .cm-md-html-table-wrap {
	display: block;
	width: max-content;
	max-width: 100%;
	margin: 0.35em 0;
	overflow-x: auto;
	overflow-y: auto;
}
.tms-mde-export .cm-md-table { border-collapse: collapse; width: max-content; font-size: inherit; line-height: 1.4; }
/* 幅の指定が無い列の最低幅。ライブプレビューの livePreview.css と同じ値にする */
.tms-mde-export .cm-md-table .cm-md-table-auto-column { min-width: calc(1.4em + 3ic + 2ch + 1px); font-weight: 600; }
.tms-mde-export .cm-md-table.is-resized { table-layout: fixed; }
.tms-mde-export .cm-md-table.is-resized th, .tms-mde-export .cm-md-table.is-resized td { overflow-wrap: anywhere; word-break: break-word; }
.tms-mde-export .cm-md-table th, .tms-mde-export .cm-md-table td {
	padding: 0.35em 0.7em;
	border: 1px solid var(--tms-mde-color-border);
	text-align: left;
	vertical-align: top;
}
.tms-mde-export .cm-md-table th.cm-md-table-align-center, .tms-mde-export .cm-md-table td.cm-md-table-align-center { text-align: center; }
.tms-mde-export .cm-md-table th.cm-md-table-align-right, .tms-mde-export .cm-md-table td.cm-md-table-align-right { text-align: right; }
.tms-mde-export .cm-md-table th.cm-md-table-valign-middle, .tms-mde-export .cm-md-table td.cm-md-table-valign-middle { vertical-align: middle; }
.tms-mde-export .cm-md-table th.cm-md-table-valign-bottom, .tms-mde-export .cm-md-table td.cm-md-table-valign-bottom { vertical-align: bottom; }
.tms-mde-export .cm-md-table th { font-weight: 600; background: color-mix(in srgb, var(--tms-mde-color-primary) 16%, var(--tms-mde-color-surface)); }
/* 行マーカーを書いた本体行。種類ごとの色とアイコンを行の変数へ割り当てる */
.tms-mde-export .cm-md-table tr.tms-highlight-row-success { --tms-mde-table-row-bg: var(--tms-mde-color-table-row-success-bg); --tms-mde-table-row-accent: var(--tms-mde-color-table-row-success-accent); --tms-mde-table-row-icon: "\\2713"; }
/* FE0E は文字として描く指定。無いと絵文字の色付きの記号になり、accent の色が付かない */
.tms-mde-export .cm-md-table tr.tms-highlight-row-warn { --tms-mde-table-row-bg: var(--tms-mde-color-table-row-warn-bg); --tms-mde-table-row-accent: var(--tms-mde-color-table-row-warn-accent); --tms-mde-table-row-icon: "\\26A0\\FE0E"; }
.tms-mde-export .cm-md-table tr.tms-highlight-row-error { --tms-mde-table-row-bg: var(--tms-mde-color-table-row-error-bg); --tms-mde-table-row-accent: var(--tms-mde-color-table-row-error-accent); --tms-mde-table-row-icon: "\\00D7"; }
.tms-mde-export .cm-md-table tr.tms-highlight-row-info { --tms-mde-table-row-bg: var(--tms-mde-color-table-row-info-bg); --tms-mde-table-row-accent: var(--tms-mde-color-table-row-info-accent); --tms-mde-table-row-icon: "\\24D8"; }
/* 縞模様と同じくセルに塗る。左端の線は、罫線を重ねる表で太い方が残るため最初のセルの左罫線にする */
.tms-mde-export .cm-md-table tr[class*="tms-highlight-row-"] > td { background: var(--tms-mde-table-row-bg); }
.tms-mde-export .cm-md-table tr[class*="tms-highlight-row-"] > td:first-child { border-left: 3px solid var(--tms-mde-table-row-accent); }
/* アイコンは表の左の 26px に出す。印刷では本文の余白が 0 になり負の margin では用紙の外へ出るため、padding だけで空ける */
.tms-mde-export .cm-md-table-wrap:has(tr[class*="tms-highlight-row-"]) { padding-left: 26px; }
/* 基準は最初のセル。行（tr）の疑似要素は、絶対配置でも Chromium では表の 1 列分を占め、セルが右へずれる */
.tms-mde-export .cm-md-table tr[class*="tms-highlight-row-"] > td:first-child { position: relative; }
.tms-mde-export .cm-md-table tr[class*="tms-highlight-row-"] > td:first-child::before {
	content: var(--tms-mde-table-row-icon);
	position: absolute;
	/* セルの上の padding と同じ。複数行のセルでも 1 行目の文字の高さに置く */
	top: 0.35em;
	/* 基準はセルの罫線の内側のため、左罫線の 3px も足して表の左の 26px に収める */
	left: -29px;
	width: 26px;
	color: var(--tms-mde-table-row-accent);
	font-weight: 700;
	line-height: 1.4;
	text-align: center;
}
.tms-mde-export .cm-md-image { max-width: min(100%, 720px); height: auto; box-sizing: border-box; border: var(--tms-mde-image-border-width, 1px) solid var(--tms-mde-image-border-color, #888888); }
.tms-mde-export .cm-md-image.is-sized { max-width: 100%; max-height: none; height: auto; }
.tms-mde-export .cm-md-image-fallback {
	display: inline-block;
	padding: 0.25em 0.5em;
	border: 1px dashed var(--tms-mde-color-border);
	color: var(--tms-mde-color-text-muted);
}
/* 図は Pele の SVG。色はテーマ変数から --pele-* へ渡し、面の色は本文色を背景へ混ぜて作る。SVG 側に既定色があるので、この指定が無くても明るい配色で表示できる */
.tms-mde-export .cm-md-mermaid {
	--pele-bg: var(--tms-mde-color-bg);
	--pele-fg: var(--tms-mde-color-text);
	--pele-muted: var(--tms-mde-color-text-muted);
	--pele-line: var(--tms-mde-color-text);
	--pele-surface: color-mix(in srgb, var(--tms-mde-color-text) 5%, var(--tms-mde-color-bg));
	--pele-surface-alt: color-mix(in srgb, var(--tms-mde-color-text) 10%, var(--tms-mde-color-bg));
	--pele-border: color-mix(in srgb, var(--tms-mde-color-text) 46%, var(--tms-mde-color-bg));
	--pele-accent: var(--tms-mde-color-primary);
	--pele-font-mono: var(--tms-mde-font-mono);
	margin: 0.75em 0;
	overflow: auto;
}
/* 図は中央に置く。SVG の inline style が幅を 100% までに縮める */
.tms-mde-export .cm-md-mermaid > svg.pele { display: block; margin-right: auto; margin-left: auto; }
.tms-mde-export .cm-md-mermaid-error { color: var(--tms-mde-color-error); }
.tms-mde-export .cm-md-checkbox { margin-right: 0.4em; vertical-align: -0.15em; accent-color: var(--tms-mde-color-primary); }
/* 番号はラベルを文字で書くため、ブラウザの番号は出さない。ラベルが項目の内側に入るぶん左の余白を詰める */
.tms-mde-export .cm-md-numbered-list { padding-left: 1em; list-style: none; }
/* ラベルと本文を 2 列に並べ、本文の折り返しをラベルの右端へ揃える */
.tms-mde-export .cm-md-numbered-item { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 0.5em; }
.tms-mde-export .cm-md-list-label { display: inline-grid; color: var(--tms-mde-color-text); white-space: nowrap; }
/* 見えるラベルと見えない最も広いラベルを同じ升に重ね、兄弟の本文の開始位置をそろえる */
.tms-mde-export .cm-md-list-label > span { grid-area: 1 / 1; }
.tms-mde-export .cm-md-list-label-ghost { visibility: hidden; }
.tms-mde-export .cm-md-list-body > p:first-child { margin-top: 0; }
`;

/**
 * 書き出し文書のアウトライン枠
 * 本文の横に目次を置き、画面幅が狭いときの折りたたみも含む
 */
export const EXPORT_OUTLINE_CSS = `
.tms-mde-export-shell {
	--tms-mde-export-outline-width: 300px;
	display: grid;
	grid-template-columns: minmax(0, 1fr) var(--tms-mde-export-outline-width);
	grid-template-areas: "article outline";
	align-items: start;
	min-height: 100vh;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked) {
	grid-template-columns: var(--tms-mde-export-outline-width) minmax(0, 1fr);
	grid-template-areas: "outline article";
}
.tms-mde-export-shell > .tms-mde-editor-host {
	grid-area: article;
	min-width: 0;
}
.tms-mde-export-outline {
	grid-area: outline;
	position: sticky;
	top: 0;
	display: flex;
	flex-direction: row;
	align-items: stretch;
	box-sizing: border-box;
	min-height: 100vh;
	max-height: 100vh;
	padding: 0;
	overflow: hidden;
	border-left: 1px solid var(--tms-mde-color-border);
	background: var(--tms-mde-color-surface);
	color: var(--tms-mde-color-text);
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked) .tms-mde-export-outline {
	flex-direction: row-reverse;
	border-left: none;
	border-right: 1px solid var(--tms-mde-color-border);
}
.tms-mde-export-outline-resizer {
	position: relative;
	z-index: 2;
	flex: 0 0 8px;
	width: 8px;
	margin-right: -8px;
	touch-action: none;
	cursor: col-resize;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked) .tms-mde-export-outline-resizer {
	margin-right: 0;
	margin-left: -8px;
}
.tms-mde-export-outline-resizer::after {
	content: "";
	position: absolute;
	top: 0;
	bottom: 0;
	left: 3px;
	width: 2px;
	background: transparent;
}
.tms-mde-export-outline-resizer:hover::after,
.tms-mde-export-outline-resizer:focus-visible::after,
.tms-mde-export-root.is-outline-resizing .tms-mde-export-outline-resizer::after {
	background: var(--tms-mde-color-primary);
}
.tms-mde-export-outline-resizer:focus-visible { outline: none; }
.tms-mde-export-root.is-outline-resizing { cursor: col-resize; user-select: none; }
.tms-mde-export-outline-dock {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
}
.tms-mde-export-outline-toggle {
	flex: 0 0 22px;
	display: flex;
	align-items: center;
	justify-content: center;
	box-sizing: border-box;
	margin: 0;
	border: 0;
	border-right: 1px solid var(--tms-mde-color-border);
	background: var(--tms-mde-color-bg);
	color: var(--tms-mde-color-text-muted);
	font-size: 12px;
	line-height: 1;
	cursor: pointer;
	user-select: none;
}
.tms-mde-export-outline-toggle:hover {
	background: color-mix(in srgb, var(--tms-mde-color-primary) 12%, var(--tms-mde-color-bg));
	color: var(--tms-mde-color-text);
}
.tms-mde-export-outline-dock:focus-visible ~ .tms-mde-export-outline-toggle {
	outline: 2px solid var(--tms-mde-color-primary);
	outline-offset: -2px;
}
.tms-mde-export-outline-toggle::before {
	content: "»";
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked) .tms-mde-export-outline-toggle {
	border-right: none;
	border-left: 1px solid var(--tms-mde-color-border);
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked) .tms-mde-export-outline-toggle::before {
	content: "«";
}
.tms-mde-export-outline-panel {
	flex: 1 1 auto;
	min-width: 0;
	max-height: 100vh;
	padding: 16px 12px 32px;
	overflow-y: auto;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-dock:not(:checked)) {
	grid-template-columns: minmax(0, 1fr) 22px;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked):has(#tms-mde-export-outline-dock:not(:checked)) {
	grid-template-columns: 22px minmax(0, 1fr);
}
.tms-mde-export-shell:has(#tms-mde-export-outline-dock:not(:checked)) .tms-mde-export-outline-panel {
	display: none;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-dock:not(:checked)) .tms-mde-export-outline-resizer {
	display: none;
}
.tms-mde-export-shell:has(#tms-mde-export-outline-dock:not(:checked)) .tms-mde-export-outline-toggle::before {
	content: "«";
}
.tms-mde-export-shell:has(#tms-mde-export-outline-side-left:checked):has(#tms-mde-export-outline-dock:not(:checked)) .tms-mde-export-outline-toggle::before {
	content: "»";
}
.tms-mde-export-outline-header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	margin-bottom: 0.5rem;
}
.tms-mde-export-outline-title {
	margin: 0;
	font-size: 13px;
	font-weight: 600;
}
.tms-mde-export-outline-toolbar {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 6px;
	margin-left: auto;
}
.tms-mde-export-outline-fold-all {
	padding: 3px 6px;
	border: 1px solid var(--tms-mde-color-border);
	border-radius: 4px;
	background: var(--tms-mde-color-bg);
	color: var(--tms-mde-color-text);
	font: inherit;
	font-size: 11px;
	line-height: 1.4;
	white-space: nowrap;
	cursor: pointer;
}
.tms-mde-export-outline-fold-all:hover,
.tms-mde-export-outline-fold-all:focus-visible {
	border-color: var(--tms-mde-color-primary);
}
.tms-mde-export-outline-side {
	position: relative;
	display: inline-flex;
	margin: 0;
	padding: 2px;
	border: 1px solid var(--tms-mde-color-border);
	border-radius: 4px;
	background: var(--tms-mde-color-bg);
}
.tms-mde-export-outline-side-legend {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
}
.tms-mde-export-outline-side input {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
}
.tms-mde-export-outline-side label {
	padding: 2px 8px;
	border-radius: 3px;
	color: var(--tms-mde-color-text-muted);
	font-size: 11px;
	line-height: 1.4;
	cursor: pointer;
}
.tms-mde-export-outline-side input:checked + label {
	background: color-mix(in srgb, var(--tms-mde-color-primary) 22%, transparent);
	color: var(--tms-mde-color-text);
}
.tms-mde-export-outline-side input:focus-visible + label {
	outline: 2px solid var(--tms-mde-color-primary);
	outline-offset: 1px;
}
.tms-mde-export-outline-list {
	--tms-mde-outline-indent: 14px;
	--tms-mde-outline-guide-color: color-mix(in srgb, var(--tms-mde-color-border) 70%, var(--tms-mde-color-text-muted));
}
.tms-mde-export-outline-node {
	position: relative;
}
.tms-mde-export-outline-children {
	margin: 0;
	padding: 0;
	border: none;
}
.tms-mde-export-outline-fold {
	position: absolute;
	width: 1px;
	height: 1px;
	overflow: hidden;
	clip: rect(0 0 0 0);
	pointer-events: none;
}
.tms-mde-export-outline-fold:not(:checked) ~ .tms-mde-export-outline-children {
	display: none;
}
.tms-mde-export-outline-row {
	position: relative;
	display: flex;
	align-items: center;
	min-width: 0;
	padding-left: calc(8px + (var(--tms-mde-outline-level) - 1) * var(--tms-mde-outline-indent));
}
.tms-mde-export-outline-guides {
	position: absolute;
	top: 0;
	bottom: 0;
	left: 8px;
	display: flex;
	pointer-events: none;
}
.tms-mde-export-outline-guide {
	position: relative;
	flex: 0 0 var(--tms-mde-outline-indent);
	width: var(--tms-mde-outline-indent);
}
.tms-mde-export-outline-guide::after {
	content: "";
	position: absolute;
	top: 0;
	bottom: 0;
	left: 6px;
	width: 1px;
	background-color: var(--tms-mde-outline-guide-color);
}
.tms-mde-export-outline-twist {
	flex: 0 0 16px;
	width: 16px;
	height: 22px;
	color: var(--tms-mde-color-text-muted);
	font-size: 9px;
	font-weight: 400;
	line-height: 22px;
	text-align: center;
	user-select: none;
	cursor: pointer;
}
.tms-mde-export-outline-twist::before {
	content: "▼";
}
.tms-mde-export-outline-fold:not(:checked) + .tms-mde-export-outline-row .tms-mde-export-outline-twist::before {
	content: "▶";
}
.tms-mde-export-outline-twist.is-leaf {
	cursor: default;
	pointer-events: none;
}
.tms-mde-export-outline-twist.is-leaf::before {
	content: none;
}
.tms-mde-export-outline-item {
	display: block;
	flex: 1 1 auto;
	min-width: 0;
	padding: 5px 8px 5px 2px;
	overflow: hidden;
	border-radius: 4px;
	color: var(--tms-mde-color-text-muted);
	font-size: 12px;
	line-height: 1.4;
	text-decoration: none;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.tms-mde-export-outline-item:hover,
.tms-mde-export-outline-item:focus-visible {
	background-color: var(--tms-mde-color-bg);
	color: var(--tms-mde-color-text);
}
.tms-mde-export-outline-item.is-active {
	background-color: color-mix(in srgb, var(--tms-mde-color-primary) 18%, transparent);
	color: var(--tms-mde-color-text);
	font-weight: 600;
}
.tms-mde-export-outline-empty {
	margin: 0;
	padding: 8px 4px;
	color: var(--tms-mde-color-text-muted);
	font-size: 12px;
}
.tms-mde-export :target {
	outline: 2px solid color-mix(in srgb, var(--tms-mde-color-primary) 55%, transparent);
	outline-offset: 2px;
}
`;

/**
 * 書き出しの印刷用スタイル
 * 用紙は A4 で、画面用の枠やアウトラインを印刷時に畳む
 */
export const EXPORT_PRINT_CSS = `
@page { size: A4; margin: 16mm 14mm; }
.tms-mde-export-root, .tms-mde-export-root * {
	-webkit-print-color-adjust: exact;
	print-color-adjust: exact;
}
@media print {
	.tms-mde-export-heading-fold { display: none !important; }
	.tms-mde-export-heading-fold-hidden { display: revert !important; }
	.tms-mde-export-outline { display: none !important; }
	.tms-mde-export-shell { display: block; }
	.tms-mde-export { max-width: none; padding: 0; }
	.tms-mde-export-root {
		--mde-snippet-table-max-height: none;
	}
	.tms-mde-editor-host .cm-md-table-wrap,
	.tms-mde-export .cm-md-table-wrap,
	.tms-mde-editor-host .cm-md-mermaid,
	.tms-mde-export .cm-md-mermaid,
	.tms-mde-editor-host .cm-md-mermaid-wrap,
	.tms-mde-export pre {
		max-height: none !important;
		overflow: visible !important;
	}
	.tms-mde-export .cm-md-table {
		break-inside: auto;
	}
	/* 短い列が多い表を用紙の幅からはみ出させないため、印刷では列の最低幅を外す */
	.tms-mde-export .cm-md-table .cm-md-table-auto-column {
		min-width: 0;
	}
	.tms-mde-export .cm-md-callout, .tms-mde-export .cm-md-mermaid {
		break-inside: avoid;
	}
}
`;
