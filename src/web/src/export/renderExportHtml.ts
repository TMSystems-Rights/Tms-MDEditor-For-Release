/**
 * Markdown を、プレビューと同じ見た目の自己完結 HTML へ変換する
 * @file
 */

import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { highlightTree, tags, tagHighlighter } from '@lezer/highlight';
import { IsTaskMarkerChecked } from '../editor/checkboxToggle';
import { CollectCodeHighlightRanges, SplitInlineCodeLanguageContent } from '../editor/codeHighlight';
import { ExtractCodeLanguageName, GetLoadedCodeLanguage, RequestCodeLanguage } from '../editor/codeLanguage';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { BuildOutlineTree, CollectOutlineItems, type OutlineItem, type OutlineTreeNode } from '../outline/outline';
import type { CustomDecorationRule, ExportOutlineSettings, ImageBorderSettings, ListNumberingSettings } from '../types/app';
import { BuildCodeFontCss, SanitizeCssFontFamily } from '../app/codeFont';
import { BuildImageBorderCss } from '../app/imageBorder';
import { ExtractImageAltAndUrl, ExtractWikiEmbedPath } from '../livePreview/blockWidgets';
import { CollectCustomDecorationRangesFromDoc, CollectCustomDecorationRangesFromText, CompileCustomDecorationRules, type CompiledCustomDecorationRule, type CustomDecorationRange } from '../livePreview/customDecorations';
import { IsAllowedHtmlTagName, ParseHtmlTag, SanitizeHtmlAttributes, VOID_HTML_TAGS } from '../livePreview/htmlSanitizer';
import { ClassifyImageSource, type ImageSourceKind, type ImageSpec } from '../livePreview/imageWidget';
import { SplitImageAlt, SplitWikiEmbedTarget } from '../livePreview/imageSize';
import { SplitWikiLinkAlias } from '../livePreview/wikiLink';
import { FindCalloutInfo } from '../livePreview/lineDecorations';
import { FindWidestOrderedListLabel, FormatOrderedListItemLabel, ResolveListNumbering } from '../livePreview/orderedListLabels';
import { ExtractFencedCodeInfo, ExtractFencedCodeText, IsMermaidFencedCode, RenderMermaidSource, type MermaidRenderFont } from '../livePreview/mermaidWidget';
import { ExtractTableData, type TableCellNode } from '../livePreview/tableWidget';
import { BuildTableOccupancy, CellAlignmentClassNames, GetTableColumnAlign, IsCoveredTableCell, ParseCellSpan, ReadTableLayout, type CellAlign } from '../livePreview/tableMerge';
import { ClampColumnWidth, ClampRowHeight, ResolveFixedTableWidth, TABLE_AUTO_COLUMN_CLASS } from '../livePreview/tableResize';
import { IsHtmlTableBlock, SanitizeHtmlTable } from '../livePreview/htmlTable';
import { EXPORT_OUTLINE_CSS, EXPORT_PREVIEW_CSS, EXPORT_PRINT_CSS, EXPORT_THEME_DARK_CSS, EXPORT_THEME_LIGHT_CSS } from './exportCss';
import { EscapeAttribute, EscapeHtml, EscapeInlineHtml } from './htmlEscape';

/** 構文木を末尾まで作る待ち時間（ミリ秒）。大きい文書でもここで打ち切る */
const FULL_PARSE_TIMEOUT_MS = 20_000;

/**
 * 書き出しが画像を解決するときに渡す、文書上の画像 1 件
 */
export type ExportImageRequest = {
	/** 文書に書かれた画像記法の原文 */
	raw: string;
	/** ローカル、リモート、埋め込みなどの種類 */
	kind: ImageSourceKind;
	/** 代替テキスト。幅指定を除いた表示名 */
	alt: string;
	/** 埋め込み記法なら true。リンク記法なら false */
	embed: boolean;
	/** 相対パスの基準になる文書パス。未保存なら null */
	documentPath: string | null;
};

/**
 * Mermaid を SVG にした結果
 * 失敗しても HTML 変換は続け、図の代わりにエラーを出す
 */
export type ExportMermaidResult = {
	/** 図を SVG にできたか */
	ok: boolean;
	/** 成功したときの SVG。失敗時は省略 */
	svg?: string;
	/** 失敗理由。成功時は省略 */
	error?: string;
};

/**
 * HTML 変換の入力
 * 画像と Mermaid の解決を省略したときは、代替表示で書き出す
 */
export type RenderExportHtmlOptions = {
	/** 変換する本文 */
	markdown: string;
	/** HTML の title。省略時は呼び出し側の既定 */
	title?: string;
	/** 画像の相対パスを解く文書パス。未保存なら null */
	filePath?: string | null;
	/** 書き出しの明暗 */
	theme: 'light' | 'dark';
	/** 本文フォント。省略時は CSS の既定 */
	editorFontFamily?: string;
	/** 本文の大きさ（px）。省略時は CSS の既定 */
	editorFontSize?: number;
	/** 等幅フォント。省略時は CSS の既定 */
	codeFontFamily?: string;
	/** 画像枠線。未指定の項目は既定 */
	imageBorder?: Partial<ImageBorderSettings>;
	/** 番号付きリストの採番ルール。省略時と未知の値は既定 */
	listNumbering?: ListNumberingSettings;
	/** 有効な CSS スニペット。並びが適用順 */
	snippetsCss?: string[];
	/** カスタム装飾ルール。無効なものは変換時に除く */
	customDecorations?: CustomDecorationRule[];
	/** リモート画像を取得するか。false なら代替表示 */
	loadRemoteImages?: boolean;
	/** 書き出しのアウトライン設定。未指定の項目は既定 */
	outline?: Partial<ExportOutlineSettings>;
	/** 画像を Data URL などへ解決する。null は未解決。PDF では media 相対パスも返す。省略時は代替表示 */
	ResolveImage?: (request: ExportImageRequest) => Promise<string | null>;
	/** Mermaid を SVG にする。省略時は同梱の Pele で描く。色は書き出し CSS の --pele-* 変数が決める */
	RenderMermaid?: (source: string, font: MermaidRenderFont) => Promise<ExportMermaidResult>;
};

/**
 * 変換のあいだ共有する、構文木と解決関数
 */
type ExportContext = {
	/** 変換に使う、構文木つきの文書 */
	state: EditorState;
	/** 書き出しの明暗 */
	theme: 'light' | 'dark';
	/** コンパイル済みの装飾ルール */
	rules: CompiledCustomDecorationRule[];
	/** 本文上の装飾範囲 */
	decorationRanges: CustomDecorationRange[];
	/** リモート画像を取得するか */
	loadRemoteImages: boolean;
	/** 相対パスの基準。未保存なら null */
	filePath: string | null;
	/** 見出しの開始位置から、HTML の id */
	headingIds: Map<number, string>;
	/** 番号付きリストの採番ルール。8 階層すべてを持つ */
	listNumbering: ListNumberingSettings;
	/** 画像解決。失敗時は null を返す */
	resolveImage: (request: ExportImageRequest) => Promise<string | null>;
	/** Mermaid を SVG にする */
	renderMermaid: (source: string, font: MermaidRenderFont) => Promise<ExportMermaidResult>;
	/** 図のラベルの文字幅を測るフォント。書き出し CSS の本文フォントと同じ */
	mermaidFont: MermaidRenderFont;
};

/** HTML へ文字として出さない構文マーク。記号自体は別の要素へ置き換える */
const SKIP_MARKS = new Set(['HeaderMark', 'SetextHeadingMark', 'ListMark', 'QuoteMark', 'CodeMark', 'LinkMark', 'EmphasisMark', 'HighlightMark', 'WikiLinkMark', 'WikiEmbedMark', 'CalloutMark', 'CalloutType', 'CalloutFoldMark', 'TaskMarker', 'YamlFrontMatter', 'YamlFrontMatterMark', 'YamlFrontMatterContent']);

/** 見出しノード名から、1 始まりのレベル */
const HEADING_LEVELS: Record<string, number> = {
	ATXHeading1: 1,
	ATXHeading2: 2,
	ATXHeading3: 3,
	ATXHeading4: 4,
	ATXHeading5: 5,
	ATXHeading6: 6,
	SetextHeading1: 1,
	SetextHeading2: 2
};

/** フェンスコードへ付けるハイライトのクラス */
const EXPORT_CODE_HIGHLIGHTER = tagHighlighter([
	{ tag: tags.keyword, class: 'cm-md-syntax-keyword' },
	{ tag: [tags.atom, tags.bool, tags.labelName], class: 'cm-md-syntax-atom' },
	{ tag: [tags.number, tags.literal], class: 'cm-md-syntax-number' },
	{ tag: [tags.string, tags.special(tags.string)], class: 'cm-md-syntax-string' },
	{ tag: [tags.regexp, tags.escape], class: 'cm-md-syntax-regexp' },
	{ tag: tags.comment, class: 'cm-md-syntax-comment' },
	{ tag: [tags.variableName, tags.special(tags.variableName)], class: 'cm-md-syntax-variable' },
	{ tag: [tags.typeName, tags.namespace, tags.className], class: 'cm-md-syntax-type' },
	{ tag: [tags.propertyName, tags.macroName], class: 'cm-md-syntax-property' },
	{ tag: tags.invalid, class: 'cm-md-syntax-invalid' }
]);

/**
 * Markdown を自己完結 HTML 文書へ変換する
 * 画像と Mermaid はオプションの解決関数が終わるまで待つ
 * @param options - 本文、テーマ、フォント、画像解決
 * @returns スタイルとスクリプトを含む HTML 文書
 */
export async function RenderExportHtml(options: RenderExportHtmlOptions): Promise<string> {
	// Markdown を解析するための状態
	const STATE                  = EditorState.create({
		doc: options.markdown,
		extensions: [CreateTmsMarkdownSupport()]
	});
	// 組み立てたカスタム装飾のルール
	const COMPILED               = CompileCustomDecorationRules(options.customDecorations);
	// 構文木。時間内に解析し終えなければ、そこまでの木
	const TREE                   = ensureSyntaxTree(STATE, STATE.doc.length, FULL_PARSE_TIMEOUT_MS) ?? syntaxTree(STATE);
	// アウトラインの出し方
	const OUTLINE                = ResolveExportOutline(options.outline);
	// アウトラインの項目。出さないときは空
	const OUTLINE_ITEMS          = OUTLINE.enabled ? CollectOutlineItems(STATE, TREE) : [];
	// 見出しの位置ごとの id
	const HEADING_IDS            = CreateExportHeadingIdMap(OUTLINE_ITEMS);
	// ブロックを HTML にするときに使う情報
	const CONTEXT: ExportContext = {
		state: STATE,
		theme: options.theme,
		rules: COMPILED.rules,
		decorationRanges: CollectCustomDecorationRangesFromDoc(STATE.doc, COMPILED.rules),
		loadRemoteImages: options.loadRemoteImages !== false,
		filePath: options.filePath ?? null,
		headingIds: HEADING_IDS,
		// 番号付きリストの採番ルール。欠けた階層と未知の値は既定で埋める
		listNumbering: ResolveListNumbering(options.listNumbering),
		resolveImage: options.ResolveImage ?? UnresolvedExportImage,
		renderMermaid: options.RenderMermaid ?? DefaultRenderMermaid,
		// 図のラベルを測るフォント。書き出し CSS の本文フォントと大きさにそろえる
		mermaidFont: ResolveExportMermaidFont(options.editorFontFamily, options.editorFontSize)
	};

	// 本文の HTML
	const BODY                = await RenderBlocks(CONTEXT, TREE.topNode);
	// 文書の題名。空なら「無題」
	const TITLE               = EscapeHtml(options.title?.trim() || '無題');
	// 埋め込む CSS
	const EXPORT_CSS          = BuildExportCss(options);
	// ダークのテーマか
	const IS_DARK             = CONTEXT.theme === 'dark';
	// html 要素のクラス
	const HTML_CLASS          = IS_DARK ? 'tms-mde-export-root tms-mde-theme-dark' : 'tms-mde-export-root';
	// html 要素に付ける OS のテーマの属性
	const OS_THEME_ATTR       = IS_DARK ? ' data-os-theme="dark"' : '';
	// body 要素のクラス
	const BODY_CLASS          = IS_DARK ? 'tms-mde-body tms-mde-theme-dark' : 'tms-mde-body tms-mde-theme-light';
	// 本文を包む記事の HTML
	const ARTICLE             = `<article class="tms-mde-editor-host tms-mde-export">
<div class="cm-editor tms-mde-cm-live-preview">
${BODY}
</div>
</article>`;
	// 主な内容。アウトラインを出すときは横に並べる
	const MAIN                = OUTLINE.enabled ? WrapExportWithOutline(ARTICLE, OUTLINE_ITEMS) : ARTICLE;
	// 見出しの折りたたみの script
	const HEADING_FOLD_SCRIPT = `<script>${EXPORT_HEADING_FOLD_SCRIPT}</script>`;

	return `<!DOCTYPE html>
<html lang="ja" class="${HTML_CLASS}"${OS_THEME_ATTR}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${TITLE}</title>
<style>
${EXPORT_CSS}
</style>
</head>
<body class="${BODY_CLASS}">
${MAIN}
${HEADING_FOLD_SCRIPT}
</body>
</html>
`;
}

/**
 * エクスポート用 CSS を組み立てる
 * @param options - オプション
 * @returns テーマ、フォント、枠線、スニペットを連結した CSS
 */
export function BuildExportCss(options: Pick<RenderExportHtmlOptions, 'theme' | 'snippetsCss' | 'editorFontFamily' | 'editorFontSize' | 'codeFontFamily' | 'imageBorder'>): string {
	// 空でないスニペットだけ。未指定は空配列として何も足さない
	const SNIPPETS = (options.snippetsCss ?? []).filter((item) => item.trim().length > 0);
	return [EXPORT_THEME_LIGHT_CSS, options.theme === 'dark' ? EXPORT_THEME_DARK_CSS : '', EXPORT_PREVIEW_CSS, BuildExportEditorTypographyCss(options.editorFontFamily, options.editorFontSize), BuildCodeFontCss(options.codeFontFamily, '.tms-mde-export-root'), BuildImageBorderCss(options.imageBorder, '.tms-mde-export-root'), ...SNIPPETS, EXPORT_OUTLINE_CSS, EXPORT_PRINT_CSS].filter(Boolean).join('\n');
}

/**
 * アプリのエディタフォントを HTML 出力へ反映する
 * @param fontFamily - エディタフォント
 * @param fontSize - エディタフォントサイズ
 * @returns 本文とコードのフォント指定。空なら空文字
 */
function BuildExportEditorTypographyCss(fontFamily: string | undefined, fontSize: number | undefined): string {
	// フォント指定の CSS 規則。両方空なら空文字になる
	const RULES             = [];
	// 数値として見るサイズ。未指定は NaN でサイズ規則を出さない
	const NUMERIC_FONT_SIZE = fontSize ?? Number.NaN;
	// 空白以外のフォント名があるときだけ、本文のフォント変数を上書きする
	if (fontFamily?.trim()) {
		RULES.push(`.tms-mde-export-root { --tms-mde-font-family: ${SanitizeCssFontFamily(fontFamily)}; }`);
	}

	// 有限のサイズのときだけ px 指定を出す。NaN や Infinity では出さない
	if (Number.isFinite(NUMERIC_FONT_SIZE)) {
		// 8〜72 に丸めた整数。単位は px
		const NORMALIZED = Math.min(72, Math.max(8, Math.round(NUMERIC_FONT_SIZE)));
		RULES.push(`.tms-mde-export .cm-editor { font-size: ${NORMALIZED}px; }`);
	}

	return RULES.join('\n');
}

/**
 * HTML 出力アウトライン設定を正規化する
 * @param outline - 指定値
 * @returns 有効フラグ。未指定は有効
 */
function ResolveExportOutline(outline: Partial<ExportOutlineSettings> | undefined): { enabled: boolean } {
	// 未指定は有効。false のときだけアウトラインを出さない
	return {
		// アウトラインを出すか。明示の false 以外は出す
		enabled: outline?.enabled !== false
	};
}

/**
 * 見出し位置から HTML の id を作る
 * @param index - 文書順の見出し番号。0 始まり
 * @returns `tms-mde-h-` に番号を付けた id
 */
function CreateExportHeadingId(index: number): string {
	return `tms-mde-h-${index}`;
}

/**
 * エクスポート本文の見出し開閉を行う固定スクリプト
 * 状態は保存せず、ページ読込時は常に全展開から開始する
 */
const EXPORT_HEADING_FOLD_SCRIPT = [
	'(function(){',
	'var editor=document.querySelector(".tms-mde-export > .cm-editor");',
	'if(!editor)return;',
	'var nodes=Array.prototype.slice.call(editor.children);',
	'var headings=[];',
	'var stack=[];',
	'nodes.forEach(function(node){',
	'if(!/^H[1-6]$/.test(node.tagName))return;',
	'var level=Number(node.tagName.slice(1));',
	'while(stack.length&&stack[stack.length-1].level>=level)stack.pop();',
	'var button=document.createElement("button");',
	'button.type="button";',
	'button.className="tms-mde-export-heading-fold";',
	'button.setAttribute("aria-expanded","true");',
	'button.setAttribute("aria-label","見出しを折りたたむ");',
	'button.textContent="▼";',
	'node.insertBefore(button,node.firstChild);',
	'var entry={heading:node,button:button,level:level,collapsed:false,parents:stack.slice()};',
	'headings.push(entry);stack.push(entry);',
	'});',
	'if(headings.length===0)return;',
	'function entryFor(node){for(var i=0;i<headings.length;i+=1)if(headings[i].heading===node)return headings[i];return null;}',
	'function setHidden(node,hidden){',
	'node.classList.toggle("tms-mde-export-heading-fold-hidden",hidden);',
	'if(hidden)node.setAttribute("aria-hidden","true");else node.removeAttribute("aria-hidden");',
	'}',
	'function render(){',
	'var active=[];',
	'nodes.forEach(function(node){',
	'var entry=entryFor(node);',
	'if(entry){while(active.length&&active[active.length-1].level>=entry.level)active.pop();setHidden(node,active.some(function(parent){return parent.collapsed;}));active.push(entry);}',
	'else setHidden(node,active.some(function(parent){return parent.collapsed;}));',
	'});',
	'headings.forEach(function(entry){entry.button.textContent=entry.collapsed?"▶":"▼";entry.button.setAttribute("aria-expanded",entry.collapsed?"false":"true");entry.button.setAttribute("aria-label",entry.collapsed?"見出しを展開":"見出しを折りたたむ");});',
	'}',
	'headings.forEach(function(entry){entry.button.addEventListener("click",function(ev){ev.preventDefault();entry.collapsed=!entry.collapsed;render();});});',
	'function revealEntry(entry){entry.collapsed=false;entry.parents.forEach(function(parent){parent.collapsed=false;});render();}',
	'var outline=document.getElementById("tms-mde-export-outline");',
	'if(outline)outline.addEventListener("click",function(ev){',
	'var source=ev.target;var link=source&&source.closest?source.closest("a.tms-mde-export-outline-item"):null;',
	'if(!link)return;',
	'var href=link.getAttribute("href")||"";var target=href.charAt(0)==="#"?document.getElementById(href.slice(1)):null;',
	'var entry=target?entryFor(target):null;if(entry)revealEntry(entry);',
	'});',
	'function revealHash(){',
	'if(!location.hash)return;',
	'var target=document.getElementById(decodeURIComponent(location.hash.slice(1)));',
	'var entry=target?entryFor(target):null;',
	'if(!entry)return;',
	'revealEntry(entry);',
	'}',
	'window.addEventListener("hashchange",revealHash);',
	'render();revealHash();',
	'})();'
].join('');

/**
 * 見出し位置と id の対応を作る
 * @param items - アウトライン項目
 * @returns 見出しの開始位置から HTML id
 */
function CreateExportHeadingIdMap(items: OutlineItem[]): Map<number, string> {
	return new Map(items.map((item, index) => [item.from, CreateExportHeadingId(index)]));
}

/**
 * 本文をアウトライン付きのシェルで包む
 * @param article - 本文 HTML
 * @param items - 見出し
 * @returns 本文とアウトラインを並べた HTML
 */
function WrapExportWithOutline(article: string, items: OutlineItem[]): string {
	return `<div class="tms-mde-export-shell">
${article}
${RenderExportOutlineNav(items)}
</div>`;
}

/**
 * アウトラインの開閉と本文スクロール追従を行う固定スクリプト
 * Markdown 由来の文字列は埋め込まない
 */
const EXPORT_OUTLINE_SCRIPT = [
	'(function(){',
	'var root=document.getElementById("tms-mde-export-outline");',
	'if(!root)return;',
	'var shell=root.closest(".tms-mde-export-shell");',
	'var panel=root.querySelector(".tms-mde-export-outline-panel");',
	'var resizer=root.querySelector(".tms-mde-export-outline-resizer");',
	'var widthKey="tms-mde-export-outline-width";',
	'var minWidth=180;',
	'var minArticleWidth=240;',
	'function clampWidth(width){',
	'var shellWidth=shell?shell.getBoundingClientRect().width:window.innerWidth;',
	'return Math.round(Math.min(Math.max(minWidth,shellWidth-minArticleWidth),Math.max(minWidth,width)));',
	'}',
	'function applyWidth(width,save){',
	'if(!shell)return;',
	'var next=clampWidth(width);',
	'shell.style.setProperty("--tms-mde-export-outline-width",next+"px");',
	'if(resizer)resizer.setAttribute("aria-valuenow",String(next));',
	'if(save){try{localStorage.setItem(widthKey,String(next));}catch(_error){}}',
	'}',
	'try{var storedWidth=Number(localStorage.getItem(widthKey));if(storedWidth>0)applyWidth(storedWidth,false);}catch(_error){}',
	'if(resizer&&shell){',
	'var resizePointer=null;',
	'var resizeStartWidth=300;',
	'resizer.addEventListener("pointerdown",function(ev){',
	'if(ev.button!==0||resizePointer!==null)return;',
	'ev.preventDefault();resizePointer=ev.pointerId;resizeStartWidth=root.getBoundingClientRect().width;',
	'resizer.setPointerCapture(ev.pointerId);document.documentElement.classList.add("is-outline-resizing");',
	'});',
	'resizer.addEventListener("pointermove",function(ev){',
	'if(ev.pointerId!==resizePointer)return;',
	'var rect=shell.getBoundingClientRect();',
	'var left=root.querySelector("#tms-mde-export-outline-side-left").checked;',
	'applyWidth(left?ev.clientX-rect.left:rect.right-ev.clientX,false);',
	'});',
	'function finishResize(ev,save){',
	'if(ev.pointerId!==resizePointer)return;',
	'if(resizer.hasPointerCapture(ev.pointerId))resizer.releasePointerCapture(ev.pointerId);',
	'resizePointer=null;document.documentElement.classList.remove("is-outline-resizing");',
	'applyWidth(save?root.getBoundingClientRect().width:resizeStartWidth,save);',
	'}',
	'resizer.addEventListener("pointerup",function(ev){finishResize(ev,true);});',
	'resizer.addEventListener("pointercancel",function(ev){finishResize(ev,false);});',
	'resizer.addEventListener("keydown",function(ev){',
	'if(ev.key!=="ArrowLeft"&&ev.key!=="ArrowRight")return;',
	'ev.preventDefault();',
	'var left=root.querySelector("#tms-mde-export-outline-side-left").checked;',
	'var direction=ev.key==="ArrowRight"?1:-1;',
	'applyWidth(root.getBoundingClientRect().width+direction*(left?1:-1)*10,true);',
	'});',
	'}',
	'var links=Array.prototype.slice.call(root.querySelectorAll("a.tms-mde-export-outline-item"));',
	'var entries=[];',
	'links.forEach(function(link){',
	'var href=link.getAttribute("href")||"";',
	'var heading=href.charAt(0)==="#"?document.getElementById(href.slice(1)):null;',
	'if(heading)entries.push({link:link,heading:heading});',
	'});',
	'var activeLink=null;',
	'var frame=0;',
	'function setFolds(open){',
	'root.querySelectorAll("input.tms-mde-export-outline-fold").forEach(function(el){el.checked=open;});',
	'}',
	'function expandAncestors(link){',
	'var node=link.closest(".tms-mde-export-outline-node");',
	'while(node&&root.contains(node)){',
	'var fold=node.firstElementChild;',
	'if(fold&&fold.matches("input.tms-mde-export-outline-fold"))fold.checked=true;',
	'var parent=node.parentElement;',
	'node=parent?parent.closest(".tms-mde-export-outline-node"):null;',
	'}',
	'}',
	'function reveal(link){',
	'if(!panel||!link)return;',
	'expandAncestors(link);',
	'var itemRect=link.getBoundingClientRect();',
	'var panelRect=panel.getBoundingClientRect();',
	'var margin=6;',
	'if(itemRect.top<panelRect.top+margin)panel.scrollTop+=itemRect.top-panelRect.top-margin;',
	'else if(itemRect.bottom>panelRect.bottom-margin)panel.scrollTop+=itemRect.bottom-panelRect.bottom+margin;',
	'}',
	'function setActive(link){',
	'if(activeLink!==link){',
	'links.forEach(function(item){',
	'var active=item===link;',
	'item.classList.toggle("is-active",active);',
	'if(active)item.setAttribute("aria-current","location");else item.removeAttribute("aria-current");',
	'});',
	'activeLink=link;',
	'}',
	'reveal(link);',
	'}',
	'function syncActive(){',
	'if(entries.length===0){setActive(null);return;}',
	'var threshold=Math.min(120,window.innerHeight*0.25);',
	'var current=null;',
	'for(var i=0;i<entries.length;i+=1){',
	'if(entries[i].heading.getBoundingClientRect().top>threshold)break;',
	'current=entries[i].link;',
	'}',
	'var doc=document.documentElement;',
	'if(doc.scrollHeight>window.innerHeight+1&&window.scrollY+window.innerHeight>=doc.scrollHeight-1)current=entries[entries.length-1].link;',
	'setActive(current);',
	'}',
	'function scheduleSync(){',
	'if(frame)return;',
	'frame=window.requestAnimationFrame(function(){frame=0;syncActive();});',
	'}',
	'root.addEventListener("click",function(ev){',
	'var t=ev.target;',
	'if(!t||!t.closest)return;',
	'if(t.closest("[data-outline-expand]"))setFolds(true);',
	'if(t.closest("[data-outline-collapse]"))setFolds(false);',
	'scheduleSync();',
	'});',
	'window.addEventListener("scroll",scheduleSync,{passive:true});',
	'window.addEventListener("resize",scheduleSync);',
	'window.addEventListener("hashchange",scheduleSync);',
	'window.addEventListener("load",scheduleSync);',
	'scheduleSync();',
	'})();'
].join('');

/**
 * 閲覧者が左右を切り替えられるアウトライン見出しを描画する
 * @returns 左右の切り替えと見出しを含む断片
 */
function RenderExportOutlineHeader(): string {
	return `<header class="tms-mde-export-outline-header">
<h2 class="tms-mde-export-outline-title">アウトライン</h2>
<div class="tms-mde-export-outline-toolbar">
<button type="button" class="tms-mde-export-outline-fold-all" data-outline-expand>すべて展開</button>
<button type="button" class="tms-mde-export-outline-fold-all" data-outline-collapse>すべて折りたたむ</button>
<fieldset class="tms-mde-export-outline-side">
<legend class="tms-mde-export-outline-side-legend">位置</legend>
<input type="radio" name="tms-mde-export-outline-side" id="tms-mde-export-outline-side-left" value="left">
<label for="tms-mde-export-outline-side-left">左</label>
<input type="radio" name="tms-mde-export-outline-side" id="tms-mde-export-outline-side-right" value="right" checked>
<label for="tms-mde-export-outline-side-right">右</label>
</fieldset>
</div>
</header>`;
}

/**
 * HTML 出力用のアウトラインを描画する
 * @param items - 見出し
 * @returns 見出し一覧の nav
 */
function RenderExportOutlineNav(items: OutlineItem[]): string {
	// 左右の切り替えと見出し。項目が無くても出す
	const HEADER = RenderExportOutlineHeader();
	// 幅変更と現在見出しの追従。本文の文字列は含まない
	const SCRIPT = `<script>${EXPORT_OUTLINE_SCRIPT}</script>`;
	// 格納チェック、幅のつまみ、表示切り替え。見出しが無くても残す
	const TOGGLE = `<input type="checkbox" id="tms-mde-export-outline-dock" class="tms-mde-export-outline-dock" checked>
<div class="tms-mde-export-outline-resizer" role="separator" aria-label="アウトラインの幅を変更" aria-orientation="vertical" tabindex="0"></div>
<label for="tms-mde-export-outline-dock" class="tms-mde-export-outline-toggle" title="アウトラインの表示を切り替える" aria-label="アウトラインの表示を切り替える"></label>`;
	// 見出しが無い。一覧の代わりに空である旨を出す
	if (items.length === 0) {
		return `<nav id="tms-mde-export-outline" class="tms-mde-export-outline" aria-label="アウトライン">
${TOGGLE}
<div class="tms-mde-export-outline-panel">
${HEADER}
<p class="tms-mde-export-outline-empty">見出しはありません</p>
</div>
${SCRIPT}
</nav>`;
	}

	return `<nav id="tms-mde-export-outline" class="tms-mde-export-outline" aria-label="アウトライン">
${TOGGLE}
<div class="tms-mde-export-outline-panel">
${HEADER}
${RenderExportOutlineTree(BuildOutlineTree(items), 'tms-mde-export-outline-list')}
</div>
${SCRIPT}
</nav>`;
}

/**
 * アウトラインツリーを入れ子のノードにする
 * @param nodes - ノード
 * @param listClass - ラッパの class
 * @returns 入れ子のリスト HTML
 */
function RenderExportOutlineTree(nodes: readonly OutlineTreeNode[], listClass: string): string {
	// この階層に見出しが無い。空の入れ子は出さない
	if (nodes.length === 0) return '';
	// 同じ階層の見出し HTML。子は各ノード側で続ける
	const ITEMS = nodes.map((node) => RenderExportOutlineNode(node)).join('\n');
	return `<div class="${listClass}">\n${ITEMS}\n</div>`;
}

/**
 * 見出しレベルに応じたインデント縦線を描く
 * @param level - 見出しレベル
 * @returns レベルの深さに応じたガイド HTML
 */
function RenderExportOutlineGuides(level: number): string {
	// 縦線の本数。レベル 1 は 0 で、線は出さない
	const COUNT = Math.max(0, level - 1);
	// 最上位。インデント線は要らない
	if (COUNT === 0) return '';
	// 深さの分だけ並べた縦線
	const MARKS = Array.from({ length: COUNT }, () => '<span class="tms-mde-export-outline-guide"></span>').join('');
	return `<span class="tms-mde-export-outline-guides" aria-hidden="true">${MARKS}</span>`;
}

/**
 * アウトラインの1見出しを描画する
 * @param node - ノード
 * @returns 1 見出しと、その子の HTML
 */
function RenderExportOutlineNode(node: OutlineTreeNode): string {
	// 本文の見出しへ飛ぶ id。文書順の番号
	const HEADING_ID = CreateExportHeadingId(node.index);
	// 表示する見出し文字列。HTML として解釈させない
	const TITLE      = EscapeHtml(node.item.title);
	// 行の開始。レベルはインデント用の CSS 変数
	const ROW_START  = `<div class="tms-mde-export-outline-row" style="--tms-mde-outline-level: ${node.item.level}">${RenderExportOutlineGuides(node.item.level)}`;
	// 本文の該当見出しへのリンク
	const LINK       = `<a class="tms-mde-export-outline-item" href="#${HEADING_ID}">${TITLE}</a>`;
	// 子見出しが無い。開閉チェックは出さず、葉の印だけ置く
	if (node.children.length === 0) {
		return `<div class="tms-mde-export-outline-node">${ROW_START}<span class="tms-mde-export-outline-twist is-leaf" aria-hidden="true"></span>${LINK}</div></div>`;
	}

	// 子を開閉するチェックの id。見出しごとに一意
	const FOLD_ID = `tms-mde-export-outline-fold-${node.index}`;
	return `<div class="tms-mde-export-outline-node"><input type="checkbox" class="tms-mde-export-outline-fold" id="${FOLD_ID}" checked>${ROW_START}<label class="tms-mde-export-outline-twist" for="${FOLD_ID}" aria-label="見出しの開閉"></label>${LINK}</div>${RenderExportOutlineTree(node.children, 'tms-mde-export-outline-children')}</div>`;
}

/**
 * 画像を解決できないときの既定実装
 * @returns 常に null。呼び出し側が代替表示にする
 */
async function UnresolvedExportImage(): Promise<null> {
	return null;
}

/** 本文フォントの指定が無いときに図のラベルを測るフォント。書き出し CSS の --tms-mde-font-family の既定と同じ */
const DEFAULT_EXPORT_MERMAID_FONT_FAMILY = '"Segoe UI", "Meiryo", sans-serif';

/** 本文の大きさの指定が無いときの、図のラベルの大きさ（px）。ブラウザの既定と同じ */
const DEFAULT_EXPORT_MERMAID_FONT_SIZE = 16;

/**
 * 書き出す図のラベルのフォントを決める
 * 本文フォントと同じ値を測り、SVG 側は書き出し CSS の --pele-font で同じフォントを使う
 * @param fontFamily - 本文フォント。空白だけ、または未指定なら既定
 * @param fontSize - 本文の大きさ（px）。有限でないときは 16。8〜72 に丸めるのは本文の CSS と同じ
 * @returns Pele へ渡すフォントと大きさ
 */
export function ResolveExportMermaidFont(fontFamily: string | undefined, fontSize: number | undefined): MermaidRenderFont {
	// 数値として見るサイズ。未指定は NaN で既定を使う
	const NUMERIC_FONT_SIZE = fontSize ?? Number.NaN;
	// 図のラベルを測るフォント
	return {
		// 本文と同じフォント。空なら書き出し CSS の既定
		fontFamily: fontFamily?.trim() ? SanitizeCssFontFamily(fontFamily) : DEFAULT_EXPORT_MERMAID_FONT_FAMILY,
		// 本文と同じ大きさ（px）。有限でなければ既定
		fontSize: Number.isFinite(NUMERIC_FONT_SIZE) ? Math.min(72, Math.max(8, Math.round(NUMERIC_FONT_SIZE))) : DEFAULT_EXPORT_MERMAID_FONT_SIZE
	};
}

/**
 * 同梱の Pele で Mermaid を SVG にする
 * 失敗しても例外にはせず、結果の ok を false にする
 * @param source - 図のソース
 * @param font - ラベルを測るフォントと大きさ
 * @returns 成功時は SVG、失敗時は理由を含む結果
 */
async function DefaultRenderMermaid(source: string, font: MermaidRenderFont): Promise<ExportMermaidResult> {
	// 同梱描画の結果。失敗でも例外にはしない
	const RESULT = await RenderMermaidSource(source, font);
	// SVG が得られた
	if (RESULT.ok) {
		// 書き出しが図として埋め込む結果
		return {
			// 描画できた印
			ok: true,
			// 埋め込む SVG
			svg: RESULT.svg
		};
	}

	// 図の代わりに出す失敗
	return {
		// 描画できなかった印
		ok: false,
		// 失敗理由。画面の代替表示に使う
		error: RESULT.error
	};
}

/**
 * ブロック列を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param parent - 親ノード
 * @returns 並べたブロックの HTML
 */
async function RenderBlocks(context: ExportContext, parent: SyntaxNode): Promise<string> {
	return RenderChildBlocks(context, parent, () => false);
}

/**
 * 子ブロックを描画し、ソース上の空行を残す
 * @param context - 変換中の構文木、装飾、画像解決
 * @param parent - 親ノード
 * @param shouldSkip - 飛ばす子
 * @returns 子ブロックと、間の空行を含む HTML
 */
async function RenderChildBlocks(context: ExportContext, parent: SyntaxNode, shouldSkip: (node: SyntaxNode) => boolean): Promise<string> {
	// 子と、そのあいだの空行。空なら空文字になる
	const PARTS: string[] = [];
	// 次の空行を数え始める位置。親の先頭から進む
	let cursor            = parent.from;
	for (let child = parent.firstChild; child; child = child.nextSibling) {
		PARTS.push(...RepeatExportBlankLines(CountBlankLines(context.state, cursor, child.from)));
		// 引用符など、出力しない子。中身は進めず位置だけ進める
		if (shouldSkip(child)) {
			cursor = child.to;
			continue;
		}

		// その子の HTML。空文字は出さない対象
		const HTML = await RenderBlock(context, child);
		// 描画結果がある。空行の代わりにはしない
		if (HTML) {
			PARTS.push(HTML);
			// 段落なのに中身が空。ソース上の空行として残す
		} else if (child.name === 'Paragraph') {
			PARTS.push(...RepeatExportBlankLines(CountBlankLines(context.state, child.from, child.to)));
		}

		cursor = child.to;
	}

	PARTS.push(...RepeatExportBlankLines(CountBlankLines(context.state, cursor, parent.to)));
	return PARTS.join('\n');
}

/**
 * 範囲内の空行数を返す。直前ブロックの行の残りは数えない
 * @param state - 文書
 * @param from - 開始
 * @param to - 終了
 * @returns 範囲内の空行数
 */
function CountBlankLines(state: EditorState, from: number, to: number): number {
	// 範囲が空、または逆順。空行は無い
	if (from >= to) {
		return 0;
	}

	// 数えた空行。空白だけの行だけ増やす
	let count   = 0;
	// 範囲が始まる行。途中から始まっても、その行の手前は数えない
	const START = state.doc.lineAt(from);
	// 範囲の最後の文字がある行。終端そのものは含めない
	const LAST  = state.doc.lineAt(Math.max(from, to - 1));
	for (let number = START.number; number <= LAST.number; number += 1) {
		// その番号の行。開始位置より前の行は数えない
		const LINE = state.doc.line(number);
		// 行頭が範囲の外。前のブロックの残りと、終端以降は空行にしない
		if (LINE.from < from || LINE.from >= to) {
			continue;
		}

		// 空白しか無い行
		if (state.doc.sliceString(LINE.from, LINE.to).trim().length === 0) {
			count += 1;
		}
	}

	return count;
}

/**
 * 空行プレースホルダを繰り返す
 * @param count - 行数
 * @returns 空行プレースホルダの配列。長さは count
 */
function RepeatExportBlankLines(count: number): string[] {
	return Array.from({ length: Math.max(0, count) }, () => '<div class="cm-line cm-md-blank" aria-hidden="true"><br></div>');
}

/**
 * 1 ブロックを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - ノード
 * @returns そのブロックの HTML。YAML、表以外の生 HTML、出力しないマークは空文字
 */
async function RenderBlock(context: ExportContext, node: SyntaxNode): Promise<string> {
	// 見出しレベル。見出しでなければ undefined
	const HEADING_LEVEL = HEADING_LEVELS[node.name];
	// 見出し。アウトラインから飛べる id を付ける
	if (HEADING_LEVEL) {
		// 見出しの中身。前後の空白はタグの外へ出さない
		const INNER      = (await RenderCovered(context, node)).trim();
		// アウトラインが付けた id。対応が無ければ付けない
		const HEADING_ID = context.headingIds.get(node.from);
		// id 属性。対応が無いときは空文字
		const ID_ATTR    = HEADING_ID ? ` id="${EscapeAttribute(HEADING_ID)}"` : '';
		return `<h${HEADING_LEVEL} class="cm-line cm-md-h${HEADING_LEVEL}"${ID_ATTR}>${INNER}</h${HEADING_LEVEL}>`;
	}

	// 段落。中身が空白だけなら要素自体を出さない
	if (node.name === 'Paragraph') {
		// 段落の中身。空なら p 要素にしない
		const INNER = await RenderCovered(context, node);
		return INNER.trim() ? `<p>${INNER}</p>` : '';
	}

	// 箇条書き
	if (node.name === 'BulletList') {
		return `<ul>\n${await RenderListItems(context, node)}</ul>`;
	}

	// 番号付きリスト。番号はブラウザに振らせず、採番ルールのラベルを各項目へ書く
	if (node.name === 'OrderedList') {
		return `<ol class="cm-md-numbered-list">\n${await RenderListItems(context, node)}</ol>`;
	}

	// 引用かコールアウト
	if (node.name === 'Blockquote') {
		return RenderBlockquote(context, node);
	}

	// フェンスまたはインデントのコード。どちらかならハイライトへ回す
	if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
		return RenderFencedCode(context, node);
	}

	// 表
	if (node.name === 'Table') {
		return await RenderTable(context, node);
	}

	// 水平線
	if (node.name === 'HorizontalRule') {
		return '<hr class="cm-line cm-md-hr">';
	}

	// YAML フロントマター。本文には出さない
	if (node.name.startsWith('YamlFrontMatter')) {
		return '';
	}

	// 生の HTML ブロック。表以外は出さない
	if (node.name === 'HTMLBlock') {
		// ブロックの原文。表でなければ捨てる
		const RAW = context.state.doc.sliceString(node.from, node.to);
		// 表の HTML ではない
		if (!IsHtmlTableBlock(RAW)) {
			return '';
		}

		// 危険なタグを除いた表。空なら要素も出さない
		const HTML = SanitizeHtmlTable(RAW);
		return HTML ? `<div class="cm-md-table-wrap cm-md-html-table-wrap">${HTML}</div>` : '';
	}

	// 画像か埋め込み画像。どちらかなら解決して img にする
	if (node.name === 'Image' || node.name === 'WikiEmbed') {
		return RenderImage(context, node);
	}

	// 記号そのもの。文字としては出さない
	if (SKIP_MARKS.has(node.name)) {
		return '';
	}

	return RenderCovered(context, node);
}

/**
 * リスト項目を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param listNode - リスト
 * @returns リスト項目を含む HTML
 */
async function RenderListItems(context: ExportContext, listNode: SyntaxNode): Promise<string> {
	// 項目だけ。マーカーなどの兄弟は含めない
	const ITEMS: SyntaxNode[] = [];
	for (let child = listNode.firstChild; child; child = child.nextSibling) {
		// リスト項目。マーカー行そのものは項目にしない
		if (child.name === 'ListItem') {
			ITEMS.push(child);
		}
	}

	// 項目の li。空のリストなら空文字に近い結果になる
	const PARTS: string[] = [];
	// 兄弟で最も広いラベル。各項目のラベルをこの幅にそろえる。箇条書きは空文字
	const WIDEST          = listNode.name === 'OrderedList' ? FindWidestOrderedListLabel(context.state.doc, listNode, context.listNumbering) : '';
	for (let index = 0; index < ITEMS.length; index += 1) {
		// いま描く項目
		const CHILD  = ITEMS[index];
		// 次の項目。最後なら undefined で、うしろの空行は足さない
		const NEXT   = ITEMS[index + 1];
		// タスクならチェック状態。通常項目は null
		const TASK   = FindTaskInItem(context, CHILD);
		// 無効化したチェック。タスクでなければ空文字
		const PREFIX = TASK ? `<input type="checkbox" class="cm-md-checkbox" disabled${TASK.checked ? ' checked' : ''}>` : '';
		// マーカーを除いた項目の中身
		const INNER  = await RenderListItemContent(context, CHILD);
		// 次の項目までの空行。次が無ければ空文字
		const EXTRA  = NEXT ? RepeatExportBlankLines(CountBlankLines(context.state, CHILD.to, NEXT.from)).join('') : '';
		// 番号付きの項目のラベル。箇条書きと、記号の無い項目は null
		const LABEL  = listNode.name === 'OrderedList' ? FormatOrderedListItemLabel(context.state.doc, CHILD, context.listNumbering) : null;
		// 番号付きだけ、ラベルと本文を並べた形にする。箇条書きはブラウザの記号のまま
		if (LABEL !== null) {
			PARTS.push(`<li class="cm-md-numbered-item">${RenderOrderedListLabel(LABEL, WIDEST)}<div class="cm-md-list-body">${PREFIX}${INNER}${EXTRA}</div></li>`);
			continue;
		}

		PARTS.push(`<li>${PREFIX}${INNER}${EXTRA}</li>`);
	}

	return `${PARTS.join('\n')}\n`;
}

/**
 * 番号付きリストの項目のラベルを HTML にする
 * エディタのプレビューと同じく、兄弟で最も広いラベルを見えない形で重ね、本文の開始位置をそろえる
 * @param label - この項目の表示ラベル
 * @param widest - 兄弟で最も広いラベル。label と同じなら重ねない
 * @returns ラベルの span
 */
function RenderOrderedListLabel(label: string, widest: string): string {
	// 自分が最も広いラベルなら、重ねる相手は要らない
	if (widest === label || widest.length === 0) {
		return `<span class="cm-md-list-number cm-md-list-label">${EscapeHtml(label)}</span>`;
	}

	return `<span class="cm-md-list-number cm-md-list-label"><span class="cm-md-list-label-text">${EscapeHtml(label)}</span><span class="cm-md-list-label-ghost" aria-hidden="true">${EscapeHtml(widest)}</span></span>`;
}

/**
 * リスト項目の本文を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param item - 項目
 * @returns マーカーを除いた項目の中身
 */
async function RenderListItemContent(context: ExportContext, item: SyntaxNode): Promise<string> {
	// 項目の中身と、間の空行
	const PARTS: string[] = [];
	// 次の空行を数え始める位置
	let cursor            = item.from;
	for (let child = item.firstChild; child; child = child.nextSibling) {
		// マーカーなど、文字にしない子。位置だけ進める
		if (SKIP_MARKS.has(child.name)) {
			cursor = child.to;
			continue;
		}

		PARTS.push(...RepeatExportBlankLines(CountBlankLines(context.state, cursor, child.from)));
		// タスク行か段落。どちらかならブロック要素に包まず中身だけ出す
		if (child.name === 'Task' || child.name === 'Paragraph') {
			PARTS.push(await RenderCovered(context, child));
			cursor = child.to;
			continue;
		}

		PARTS.push(await RenderBlock(context, child));
		cursor = child.to;
	}

	PARTS.push(...RepeatExportBlankLines(CountBlankLines(context.state, cursor, item.to)));
	return PARTS.join('').trim();
}

/**
 * リスト項目のタスク状態を返す
 * @param context - 変換中の構文木、装飾、画像解決
 * @param item - 項目
 * @returns チェック状態。タスクでなければ null
 */
function FindTaskInItem(context: ExportContext, item: SyntaxNode): { checked: boolean } | null {
	// 最初に見つかったチェック状態。タスクでなければ null のまま
	let found: { checked: boolean } | null = null;
	item.cursor().iterate((child) => {
		// タスク記号で、まだ状態を取っていない。両方そろったときだけ採用する
		if (child.name === 'TaskMarker' && !found) {
			found = {
				checked: IsTaskMarkerChecked(context.state.doc.sliceString(child.from, child.to))
			};
			return false;
		}
	});
	return found;
}

/**
 * 引用またはコールアウトを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Blockquote
 * @returns blockquote またはコールアウトの HTML
 */
async function RenderBlockquote(context: ExportContext, node: SyntaxNode): Promise<string> {
	// コールアウトの種類と開始位置。普通の引用なら null
	const CALLOUT = FindCalloutInfo(context.state, node);
	// コールアウトではない引用
	if (!CALLOUT) {
		// 引用符を除いた中身
		const INNER = await RenderQuoteChildren(context, node);
		return `<blockquote class="cm-line cm-md-blockquote">${INNER}</blockquote>`;
	}

	// タイトル行と、それ以降の本文
	const { title: TITLE, body: BODY } = await SplitCalloutContent(context, node, CALLOUT.calloutFrom);
	// 種類ごとの見た目。種類名はクラスの接尾辞
	const TYPE_CLASS                   = `cm-md-callout cm-md-callout-${CALLOUT.type}`;
	// タイトル。空なら種類名を出す
	const TITLE_HTML                   = `<p class="cm-md-callout-title">${TITLE || EscapeHtml(CALLOUT.type)}</p>`;
	return `<blockquote class="${TYPE_CLASS}">${TITLE_HTML}${BODY}</blockquote>`;
}

/**
 * コールアウトのタイトル行と本文を分ける
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Blockquote
 * @param calloutFrom - コールアウト開始位置
 * @returns タイトル HTML と本文 HTML
 */
async function SplitCalloutContent(context: ExportContext, node: SyntaxNode, calloutFrom: number): Promise<{ title: string; body: string }> {
	// タイトル行の終わり。この位置までがタイトル
	const TITLE_END  = context.state.doc.lineAt(calloutFrom).to;
	// タイトル HTML。種類記号だけのときは空のまま
	let title        = '';
	// タイトル行より後の HTML
	const BODY_PARTS = [];

	for (let child = node.firstChild; child; child = child.nextSibling) {
		// 引用符や種類記号。タイトルにも本文にも出さない
		if (SKIP_MARKS.has(child.name)) {
			continue;
		}

		// タイトル行の中で終わっている
		if (child.to <= TITLE_END) {
			title += await RenderCovered(context, child);
			continue;
		}

		// タイトル行より後から始まっている
		if (child.from >= TITLE_END) {
			BODY_PARTS.push(await RenderBlock(context, child));
			continue;
		}

		title         += await RenderCovered(context, child, child.from, TITLE_END);
		// 同じ子の、タイトル行より後。空白だけなら本文に足さない
		const LEFTOVER = (await RenderCovered(context, child, TITLE_END, child.to)).trim();
		// タイトル行の続きに本文がある
		if (LEFTOVER) {
			BODY_PARTS.push(child.name === 'Paragraph' ? `<p class="cm-md-callout-body">${LEFTOVER}</p>` : LEFTOVER);
		}
	}

	// タイトルと本文。タイトルの前後空白と、空の本文片は除く
	return {
		// 表示するタイトル。空なら呼び出し側が種類名を出す
		title: title.trim(),
		// タイトル行より後。空片は連結しない
		body: BODY_PARTS.filter(Boolean).join('\n')
	};
}

/**
 * 引用の子を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Blockquote
 * @returns 引用の中身の HTML
 */
async function RenderQuoteChildren(context: ExportContext, node: SyntaxNode): Promise<string> {
	return RenderChildBlocks(context, node, (child) => SKIP_MARKS.has(child.name));
}

/**
 * フェンスコードまたは Mermaid を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - FencedCode
 * @returns ハイライトしたコード、または図の HTML
 */
async function RenderFencedCode(context: ExportContext, node: SyntaxNode): Promise<string> {
	// Mermaid のフェンス。通常のコードハイライトにはしない
	if (IsMermaidFencedCode(context.state, node)) {
		// 図のソース。フェンス記号は含まない
		const SOURCE = ExtractFencedCodeText(context.state, node);
		// 描画結果。明暗は書き出し CSS の --pele-* 変数が決めるので渡さない。失敗しても HTML 変換は続ける
		const RESULT = await context.renderMermaid(SOURCE, context.mermaidFont);
		// 成功し、SVG があり、script を含まない。どれか欠ければ図にはしない
		if (RESULT.ok && RESULT.svg && IsSafeSvg(RESULT.svg)) {
			return `<figure class="cm-md-mermaid">${RESULT.svg}</figure>`;
		}

		// 失敗理由。理由が無ければ既定の文言
		const MESSAGE = EscapeHtml(RESULT.error ?? 'Mermaid を描画できませんでした');
		return `<figure class="cm-md-mermaid-error"><p>${MESSAGE}</p><pre><code>${EscapeHtml(SOURCE)}</code></pre></figure>`;
	}

	// 言語情報の行。無ければ空
	const INFO      = ExtractFencedCodeInfo(context.state, node);
	// ハイライトに使う言語名。情報行が無ければ空
	const LANGUAGE  = ExtractCodeLanguageName(INFO);
	// コード本体。フェンス記号は含まない
	const CODE      = ExtractFencedCodeText(context.state, node);
	// 色を付けた中身。言語が無ければエスケープだけ
	const INNER     = HighlightCodeHtml(CODE, LANGUAGE);
	// 言語属性。言語が無いときは空文字
	const LANG_ATTR = LANGUAGE ? ` data-language="${EscapeAttribute(LANGUAGE)}"` : '';
	return `<pre class="cm-line cm-md-fenced-code"${LANG_ATTR}><code>${INNER}</code></pre>`;
}

/**
 * テーブルを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Table
 * @returns 結合と幅を反映した table
 */
async function RenderTable(context: ExportContext, node: SyntaxNode): Promise<string> {
	// 見出しと本文のセル。幅や結合の指定も含む
	const DATA       = ExtractTableData(context.state, node);
	// 結合で隠れるセル。隠れた位置は td を出さない
	const OCCUPANCY  = BuildTableOccupancy(DATA);
	// 列幅と行高。指定が無ければ空
	const LAYOUT     = ReadTableLayout(DATA);
	// 見出しセル。結合で隠れた列は入れない
	const HEAD_CELLS = [];
	for (let index = 0; index < DATA.headers.length; index += 1) {
		// 左の結合に覆われた見出し。セルは出さない
		if (
			IsCoveredTableCell(OCCUPANCY, {
				// 見出し行。占有表では 0
				row: 0,
				// 左からの列
				column: index
			})
		) {
			continue;
		}

		// その列の結合。占有が無ければ 1 マスとして扱う
		const SPAN  = OCCUPANCY.cells[0]?.[index];
		// colspan、rowspan、配置。1 や未指定の方向は属性にしない。横位置の属性が無ければ区切り行に従う
		const ATTRS = HtmlCellAttribute(SPAN?.colspan ?? 1, SPAN?.rowspan ?? 1, ParseCellSpan(DATA.headerSources[index]?.text ?? ''), GetTableColumnAlign(DATA, index));
		HEAD_CELLS.push(`<th${ATTRS}>${await TableCellToHtml(context, DATA.headers[index] ?? [])}</th>`);
	}

	// 見出し行。セルが無ければ thead 自体を出さない
	const HEAD      = HEAD_CELLS.length > 0 ? `<thead><tr${HtmlRowHeightAttribute(LAYOUT.heights?.[0])}>${HEAD_CELLS.join('')}</tr></thead>` : '';
	// 本文の行。空の表なら空の tbody になる
	const BODY_ROWS = [];
	for (let rowIndex = 0; rowIndex < DATA.rows.length; rowIndex += 1) {
		// その行のセル列。欠けることは想定しない
		const ROW   = DATA.rows[rowIndex]!;
		// その行で出す td。結合に隠れた列は入れない
		const CELLS = [];
		for (let index = 0; index < ROW.length; index += 1) {
			// 本文セルの位置。見出しの分だけ行を 1 ずらす
			const POSITION = {
				// 占有表の行。見出しが 0 なので本文は 1 始まり
				row: rowIndex + 1,
				// 左からの列
				column: index
			};
			// 上か左の結合に覆われている
			if (IsCoveredTableCell(OCCUPANCY, POSITION)) {
				continue;
			}

			// そのセルの結合。占有が無ければ 1 マス
			const SPAN  = OCCUPANCY.cells[POSITION.row]?.[POSITION.column];
			// colspan、rowspan、配置。横位置の属性が無ければ区切り行に従う
			const ATTRS = HtmlCellAttribute(SPAN?.colspan ?? 1, SPAN?.rowspan ?? 1, ParseCellSpan(DATA.rowSources[rowIndex]?.[index]?.text ?? ''), GetTableColumnAlign(DATA, index));
			CELLS.push(`<td${ATTRS}>${await TableCellToHtml(context, ROW[index] ?? [])}</td>`);
		}

		BODY_ROWS.push(`<tr${HtmlRowClassAttribute(DATA.rowHighlightClasses[rowIndex] ?? [])}${HtmlRowHeightAttribute(LAYOUT.heights?.[rowIndex + 1])}>${CELLS.join('')}</tr>`);
	}

	// 列ごとの指定幅か最低幅を持つ colgroup
	const COLGROUP    = HtmlTableColGroup(LAYOUT.widths, OCCUPANCY.columnCount);
	// 幅か高さが 1 つでもあるときだけ、リサイズ済みの見た目にする。どちらも無ければ通常の表
	const TABLE_CLASS = LAYOUT.widths?.some((width) => width > 0) || LAYOUT.heights?.some((height) => height > 0) ? 'cm-md-table is-resized' : 'cm-md-table';
	// 表全体へ固定する幅。単位は px。幅の指定が無い列があれば null
	const TABLE_WIDTH = ResolveFixedTableWidth(LAYOUT.widths, OCCUPANCY.columnCount);
	// 表の style。is-resized の fixed は幅の指定が無い列を 0px にするので、全列の幅がそろわない表は auto へ戻す。通常の表はもともと auto なので属性を出さない
	const STYLE_ATTR  = TABLE_WIDTH !== null ? ` style="width:${TABLE_WIDTH}px"` : TABLE_CLASS.includes('is-resized') ? ' style="table-layout:auto"' : '';
	return `<div class="cm-md-table-wrap"><table class="${TABLE_CLASS}"${STYLE_ATTR}>${COLGROUP}${HEAD}<tbody>${BODY_ROWS.join('')}</tbody></table></div>`;
}

/**
 * セルの結合と配置を、HTML 属性の文字列にする
 * @param colspan - 横方向の結合数。1 のときは属性を出さない
 * @param rowspan - 縦方向の結合数。1 のときは属性を出さない
 * @param span - セルの属性から読んだ水平と垂直の配置
 * @param columnAlign - 区切り行から読んだ列の横位置。セルに横位置の属性が無いときに使う
 * @returns 先頭に空白を含む属性。何も無ければ空文字
 */
function HtmlCellAttribute(colspan: number, rowspan: number, span: ReturnType<typeof ParseCellSpan>, columnAlign: CellAlign): string {
	// 出す属性。1 マスで配置も無ければ空のまま
	const PARTS: string[] = [];
	// 横に 2 マス以上つながっている
	if (colspan > 1) {
		PARTS.push(` colspan="${colspan}"`);
	}

	// 縦に 2 マス以上つながっている
	if (rowspan > 1) {
		PARTS.push(` rowspan="${rowspan}"`);
	}

	// 配置のクラス。左詰めかつ上詰めなら空文字
	const CLASS_NAME = CellAlignmentClassNames(span, columnAlign);
	// 配置クラスがある
	if (CLASS_NAME.length > 0) {
		PARTS.push(` class="${CLASS_NAME}"`);
	}

	return PARTS.join('');
}

/**
 * 列幅の colgroup を返す
 * @param widths - 列幅（px）。0 以下は未指定
 * @param columnCount - 表の列数
 * @returns 列幅の colgroup。幅の指定が無い列の col には、最低幅のクラスを付ける
 */
function HtmlTableColGroup(widths: number[] | undefined, columnCount: number): string {
	// 列ごとの col。幅の指定を優先し、指定の無い列には最低幅のクラスを付ける
	const COLS = Array.from({ length: columnCount }, (_, index) => {
		// この列の指定幅（px）。未指定は 0
		const WIDTH = widths?.[index] ?? 0;
		return WIDTH > 0 ? `<col style="width:${ClampColumnWidth(WIDTH)}px">` : `<col class="${TABLE_AUTO_COLUMN_CLASS}">`;
	});
	return `<colgroup>${COLS.join('')}</colgroup>`;
}

/**
 * 本体行の行マーカー（`<tms-mark-success />` など）に対応する class 属性を返す
 * エディタの表と同じクラスにする。色とアイコンは exportCss.ts の規則が付ける
 * @param classes - 行に付けるクラス。TableData.rowHighlightClasses の 1 行分
 * @returns 先頭に空白を付けた class 属性。クラスが無ければ空文字
 */
function HtmlRowClassAttribute(classes: readonly string[]): string {
	return classes.length > 0 ? ` class="${EscapeAttribute(classes.join(' '))}"` : '';
}

/**
 * 行高属性を返す
 * @param height - 行高
 * @returns 行高の style 属性。高さが無ければ空文字
 */
function HtmlRowHeightAttribute(height: number | undefined): string {
	return height && height > 0 ? ` style="height:${ClampRowHeight(height)}px"` : '';
}

/**
 * セル AST を HTML にする
 * @param context - 変換中の構文木、装飾、画像解決
 * @param nodes - セル
 * @returns セルの中身の HTML
 */
async function TableCellToHtml(context: ExportContext, nodes: TableCellNode[]): Promise<string> {
	// セル内の断片。空のセルは空文字になる
	const PARTS = await Promise.all(
		nodes.map(async (node) => {
			// プレーンテキスト。装飾ルールだけ適用する
			if (node.kind === 'text') {
				return DecorateText(node.text, context.rules);
			}

			// セル内の改行
			if (node.kind === 'br') {
				return '<br>';
			}

			// 許可した HTML タグ
			if (node.kind === 'html') {
				// class と style。空なら class だけになる
				const ATTRS = HtmlAttributeString(node.attributes.className, node.attributes.style, `cm-md-html cm-md-html-${node.tagName}`);
				// 閉じタグを持たないタグ
				if (VOID_HTML_TAGS.has(node.tagName)) {
					return `<${node.tagName}${ATTRS}>`;
				}

				return `<${node.tagName}${ATTRS}>${await TableCellToHtml(context, node.children)}</${node.tagName}>`;
			}

			// リンク
			if (node.kind === 'link') {
				return `<a class="cm-md-link" href="${EscapeAttribute(node.href)}">${await TableCellToHtml(context, node.children)}</a>`;
			}

			// Wiki リンク。遷移先は出さず表示名だけ包む
			if (node.kind === 'wikilink') {
				return `<span class="cm-md-wikilink">${await TableCellToHtml(context, node.children)}</span>`;
			}

			// セル内の画像
			if (node.kind === 'image') {
				return RenderTableCellImage(context, node.spec);
			}

			// 強調などのクラス。ハイライト、コード、打ち消しは専用クラス
			const CLASS_NAME = node.kind === 'highlight' ? 'cm-md-highlight' : node.kind === 'code' ? 'cm-md-code' : node.kind === 'strike' ? 'cm-md-strike' : `cm-md-${node.kind}`;
			// 対応する要素名。それ以外は種類名をそのままタグにする
			const TAG        = node.kind === 'highlight' ? 'mark' : node.kind === 'code' ? 'code' : node.kind === 'strike' ? 's' : node.kind;
			return `<${TAG} class="${CLASS_NAME}">${await TableCellToHtml(context, node.children)}</${TAG}>`;
		})
	);
	return PARTS.join('');
}

/**
 * 表セル内画像を HTML にする
 * @param context - 変換中の構文木、装飾、画像解決
 * @param spec - 画像
 * @returns セル内の img または代替表示
 */
async function RenderTableCellImage(context: ExportContext, spec: ImageSpec): Promise<string> {
	// 幅があるときだけ付けるクラス。幅が無ければ通常の画像クラス
	const SIZED_CLASS = spec.width ? ' cm-md-image is-sized' : ' cm-md-image';
	// 幅と高さの style。幅が無ければ空文字
	const SIZED_STYLE = ImageWidthStyle(spec.width, spec.height);
	// リモート URL で、data URL ではなく、リモート取得もしない。どれか欠ければこの代替にはしない
	if (spec.kind === 'url' && !spec.raw.startsWith('data:') && !context.loadRemoteImages) {
		return ImageFallback(spec.raw || 'リモート画像');
	}

	// 取得せずにそのまま出せる URL
	if (spec.kind === 'url') {
		return `<img class="${SIZED_CLASS.trim()}" src="${EscapeAttribute(spec.raw)}" alt="${EscapeAttribute(spec.alt)}"${SIZED_STYLE}>`;
	}

	// ローカルまたは埋め込み画像の解決依頼
	const DATA_URL = await context.resolveImage({
		// 文書に書かれたパス
		raw: spec.raw,
		// ローカルか埋め込みか
		kind: spec.kind,
		// 代替テキスト
		alt: spec.alt,
		// 埋め込み記法なら true
		embed: spec.kind === 'embed',
		// 相対パスの基準。未保存なら null
		documentPath: context.filePath
	});
	// 解決できなかった
	if (!DATA_URL) {
		return ImageFallback(spec.raw);
	}

	return `<img class="${SIZED_CLASS.trim()}" src="${EscapeAttribute(DATA_URL)}" alt="${EscapeAttribute(spec.alt)}"${SIZED_STYLE}>`;
}

/**
 * 画像または埋め込み画像を描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Image / WikiEmbed
 * @returns 解決した img。未解決なら代替表示
 */
async function RenderImage(context: ExportContext, node: SyntaxNode): Promise<string> {
	// 埋め込み記法か。通常の画像記法なら false
	const EMBED                             = node.name === 'WikiEmbed';
	// 通常画像の alt と URL。埋め込みは記法が違うので null
	const EXTRACTED                         = EMBED ? null : ExtractImageAltAndUrl(context.state, node);
	// 幅指定を含んだ alt。画像記法でなければ空
	const ALT_WITH_SIZE                     = EXTRACTED?.alt ?? '';
	// 表示名と、alt に書かれた幅。幅が無ければ size は空
	const { alt: ALT, size: MARKDOWN_SIZE } = SplitImageAlt(ALT_WITH_SIZE);
	// パス。埋め込みはターゲット、通常画像は URL。どちらも無ければ空
	const RAW_WITH_SIZE                     = EMBED ? ExtractWikiEmbedPath(context.state, node) : (EXTRACTED?.url ?? '');
	// 埋め込みのパスと幅。通常画像、または分解できないときは null
	const PARSED_EMBED                      = EMBED ? SplitWikiEmbedTarget(RAW_WITH_SIZE) : null;
	// 解決に使うパス。埋め込みの分解が無ければ記法の原文
	const RAW                               = PARSED_EMBED?.path ?? RAW_WITH_SIZE;
	// 幅と高さ。埋め込みの指定が無ければ alt 側のサイズ
	const SIZE                              = PARSED_EMBED?.size ?? MARKDOWN_SIZE;
	// ローカル、リモート、埋め込みのどれか。埋め込み記法は常に embed
	const KIND                              = EMBED ? 'embed' : ClassifyImageSource(RAW);
	// 幅があるときだけ付けるクラス
	const SIZED_CLASS                       = SIZE.width ? ' cm-md-image is-sized' : ' cm-md-image';
	// 幅と高さの style。幅が無ければ空文字
	const SIZED_STYLE                       = ImageWidthStyle(SIZE.width, SIZE.height);

	// リモート URL で、data URL ではなく、リモート取得もしない。どれか欠ければ代替にしない
	if (KIND === 'url' && !RAW.startsWith('data:') && !context.loadRemoteImages) {
		return ImageFallback(RAW || 'リモート画像');
	}

	// 取得せずにそのまま出せる URL
	if (KIND === 'url') {
		return `<img class="${SIZED_CLASS.trim()}" src="${EscapeAttribute(RAW)}" alt="${EscapeAttribute(ALT)}"${SIZED_STYLE}>`;
	}

	// ローカルまたは埋め込み画像の解決依頼
	const DATA_URL = await context.resolveImage({
		// 文書に書かれたパス
		raw: RAW,
		// ローカルか埋め込みか
		kind: KIND,
		// 幅指定を除いた代替テキスト
		alt: ALT,
		// 埋め込み記法なら true
		embed: EMBED,
		// 相対パスの基準。未保存なら null
		documentPath: context.filePath
	});
	// 解決できなかった
	if (!DATA_URL) {
		return ImageFallback(RAW);
	}

	return `<img class="${SIZED_CLASS.trim()}" src="${EscapeAttribute(DATA_URL)}" alt="${EscapeAttribute(ALT)}"${SIZED_STYLE}>`;
}

/**
 * 指定幅があるとき img の style を返す
 * @param width - 幅
 * @param height - 高さ
 * @returns 幅の style。幅が無いときは空文字で、高さは幅があるときだけ付ける
 */
function ImageWidthStyle(width: number | null, height: number | null): string {
	// 幅が無い、または 0 以下。どちらかなら style 自体を出さない
	if (!width || width <= 0) {
		return '';
	}

	// 高さの指定。正の高さがあるときだけ px、無ければ auto
	const HEIGHT_CSS = height && height > 0 ? ` height: ${height}px;` : ' height: auto;';
	return ` style="width: ${width}px; max-width: 100%;${HEIGHT_CSS}"`;
}

/**
 * 画像プレースホルダを返す
 * @param raw - 元パス
 * @returns 未解決画像の代替 HTML
 */
function ImageFallback(raw: string): string {
	return `<span class="cm-md-image-fallback">画像を読み込めません: ${EscapeHtml(raw)}</span>`;
}

/**
 * ノード配下のインラインを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - ノード
 * @param clipFrom - 切り出し開始
 * @param clipTo - 切り出し終了
 * @returns 切り出した範囲のインライン HTML
 */
async function RenderCovered(context: ExportContext, node: SyntaxNode, clipFrom: number = node.from, clipTo: number = node.to): Promise<string> {
	// ノードと切り出しの重なりの開始。重ならなければ終了以上になる
	const RANGE_FROM = Math.max(node.from, clipFrom);
	// 重なりの終了
	const RANGE_TO   = Math.min(node.to, clipTo);
	// 重なりが無い
	if (RANGE_FROM >= RANGE_TO) {
		return '';
	}

	// ここまでに連結した HTML
	let html                          = '';
	// 次に文字として出す位置。子で進む
	let pos                           = RANGE_FROM;
	// 不許可タグの内側を捨てるときのタグ名。捨てていないときは null
	let skipUntilClose: string | null = null;
	for (let child = node.firstChild; child; child = child.nextSibling) {
		// 切り出しより前で終わっている
		if (child.to <= RANGE_FROM) {
			continue;
		}

		// 切り出しより後から始まっている。以降の兄弟も範囲外
		if (child.from >= RANGE_TO) {
			break;
		}

		// 不許可タグの内側。閉じタグまで文字にしない
		if (skipUntilClose) {
			// 閉じタグ候補
			if (child.name === 'HTMLTag') {
				// タグの解釈。解釈できなければ内側のまま
				const PARSED = ParseHtmlTag(context.state.doc.sliceString(child.from, child.to));
				// 待っているタグの閉じ。名前が違う閉じでは抜けない
				if (PARSED?.kind === 'close' && PARSED.name === skipUntilClose) {
					skipUntilClose = null;
				}
			}

			pos = Math.min(child.to, RANGE_TO);
			continue;
		}

		// 生の HTML タグ
		if (child.name === 'HTMLTag') {
			// タグの解釈。解釈できなければ通常の文字として扱う
			const PARSED = ParseHtmlTag(context.state.doc.sliceString(child.from, child.to));
			// 解釈でき、許可されず、開きタグである。どれか欠ければ内側は捨てない
			if (PARSED && !PARSED.allowed && PARSED.kind === 'open') {
				// タグの前にまだ出していない文字がある
				if (child.from > pos) {
					html += EmitDecorated(context, pos, Math.min(child.from, RANGE_TO));
				}

				skipUntilClose = PARSED.name;
				pos            = Math.min(child.to, RANGE_TO);
				continue;
			}
		}

		// 記号そのもの。文字にはせず、直前の本文だけ出す
		if (SKIP_MARKS.has(child.name)) {
			// 記号の前にまだ出していない文字がある
			if (child.from > pos) {
				html += EmitDecorated(context, pos, Math.min(child.from, RANGE_TO));
			}

			pos = Math.min(child.to, RANGE_TO);
			continue;
		}

		// 子の前に、どの子にも属さない文字がある
		if (child.from > pos) {
			html += EmitDecorated(context, pos, Math.min(child.from, RANGE_TO));
		}

		// 子が切り出しに収まっている。はみ出す子は切り出して描く
		if (child.from >= RANGE_FROM && child.to <= RANGE_TO) {
			html += await RenderInline(context, child);
		} else {
			html += await RenderCovered(context, child, RANGE_FROM, RANGE_TO);
		}

		pos = Math.min(child.to, RANGE_TO);
	}

	// 不許可タグの内側ではなく、まだ出していない文字が残っている。片方だけでは足さない
	if (!skipUntilClose && pos < RANGE_TO) {
		html += EmitDecorated(context, pos, RANGE_TO);
	}

	return html;
}

/**
 * インラインノードを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - ノード
 * @returns そのインラインの HTML
 */
async function RenderInline(context: ExportContext, node: SyntaxNode): Promise<string> {
	// 斜体
	if (node.name === 'Emphasis') {
		return `<em class="cm-md-em">${await RenderCovered(context, node)}</em>`;
	}

	// 太字
	if (node.name === 'StrongEmphasis') {
		return `<strong class="cm-md-strong">${await RenderCovered(context, node)}</strong>`;
	}

	// 打ち消し
	if (node.name === 'Strikethrough') {
		return `<s class="cm-md-strike">${await RenderCovered(context, node)}</s>`;
	}

	// ハイライト
	if (node.name === 'Highlight') {
		return `<mark class="cm-md-highlight">${await RenderCovered(context, node)}</mark>`;
	}

	// インラインコード。言語指定は中身から除く
	if (node.name === 'InlineCode') {
		return RenderInlineCode(context, node);
	}

	// リンクか、自動リンクの URL。どちらかならアンカーにする
	if (node.name === 'Link' || node.name === 'URL') {
		return RenderLink(context, node);
	}

	// Wiki リンク。表示名だけを残す
	if (node.name === 'WikiLink') {
		// ページ名の開始。ページ名ノードが無ければ 0 のまま
		let pageFrom = 0;
		// ページ名の終了。ページ名ノードが無ければ 0 のまま
		let pageTo   = 0;
		node.cursor().iterate((child) => {
			// ページ名。エイリアスを含む原文の範囲
			if (child.name === 'WikiLinkPage') {
				pageFrom = child.from;
				pageTo   = child.to;
			}
		});
		// ページ名の原文。エイリアス記法を含むことがある
		const RAW          = context.state.doc.sliceString(pageFrom, pageTo);
		// 表示名と、隠す接頭辞の長さ。エイリアスが無ければ hideLength は使わない
		const SPLIT        = SplitWikiLinkAlias(RAW);
		// 表示を始める位置。エイリアスが無ければページ名の先頭
		const VISIBLE_FROM = SPLIT.alias ? pageFrom + SPLIT.hideLength : pageFrom;
		return `<span class="cm-md-wikilink">${EmitDecorated(context, VISIBLE_FROM, pageTo)}</span>`;
	}

	// 画像か埋め込み画像。どちらかなら解決して img にする
	if (node.name === 'Image' || node.name === 'WikiEmbed') {
		return RenderImage(context, node);
	}

	// インラインに現れた HTML ブロック。表以外は出さない
	if (node.name === 'HTMLBlock') {
		// ブロックの原文
		const RAW = context.state.doc.sliceString(node.from, node.to);
		// 表の HTML ではない
		if (!IsHtmlTableBlock(RAW)) {
			return '';
		}

		// 危険なタグを除いた表。空なら要素も出さない
		const HTML = SanitizeHtmlTable(RAW);
		return HTML ? `<div class="cm-md-table-wrap cm-md-html-table-wrap">${HTML}</div>` : '';
	}

	// 生の HTML タグ。許可したものだけ出す
	if (node.name === 'HTMLTag') {
		return RenderHtmlTag(context.state.doc.sliceString(node.from, node.to));
	}

	// 強制改行
	if (node.name === 'HardBreak') {
		return '<br>';
	}

	// 記号そのもの
	if (SKIP_MARKS.has(node.name)) {
		return '';
	}

	// 子を持つ未知のノード。子をたどる
	if (node.firstChild) {
		return RenderCovered(context, node);
	}

	return EmitDecorated(context, node.from, node.to);
}

/**
 * インラインコードを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - InlineCode
 * @returns 言語指定を除いた code 要素
 */
function RenderInlineCode(context: ExportContext, node: SyntaxNode): string {
	// バッククォートを含む原文
	const RAW   = context.state.doc.sliceString(node.from, node.to);
	// 前後のバッククォートを除いた中身。言語指定が残ることがある
	const INNER = RAW.replace(/^`+/, '').replace(/`+$/, '');
	// 言語とコードの分離。言語指定が無ければ null
	const SPLIT = SplitInlineCodeLanguageContent(INNER);
	// 表示するコード。読み込み済みの言語があるときだけ言語部分を除く。それ以外は中身全体
	const CODE  = SPLIT && GetLoadedCodeLanguage(SPLIT.language) ? SPLIT.code : (SPLIT?.code ?? INNER);
	return `<code class="cm-md-code">${EscapeHtml(CODE || INNER)}</code>`;
}

/**
 * リンクを描画する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param node - Link / URL
 * @returns アンカーの HTML
 */
async function RenderLink(context: ExportContext, node: SyntaxNode): Promise<string> {
	// 自動リンク。表示も href も同じ原文
	if (node.name === 'URL') {
		// リンク先であり表示文字列
		const HREF = context.state.doc.sliceString(node.from, node.to);
		return `<a class="cm-md-link" href="${EscapeAttribute(HREF)}">${EscapeHtml(HREF)}</a>`;
	}

	// リンク先。URL 子が無ければ空のまま
	let href = '';
	node.cursor().iterate((child) => {
		// リンク先の URL。表示名の子はここには入れない
		if (child.name === 'URL') {
			href = context.state.doc.sliceString(child.from, child.to);
		}
	});
	// 表示名。空なら href を表示に使う
	const LABEL = await RenderCovered(context, node);
	return `<a class="cm-md-link" href="${EscapeAttribute(href)}">${LABEL || EscapeHtml(href)}</a>`;
}

/**
 * 許可タグだけを HTML として出す
 * @param raw - 生タグ
 * @returns 許可したタグ。それ以外はエスケープした文字
 */
function RenderHtmlTag(raw: string): string {
	// タグの解釈。解釈できなければ出さない
	const PARSED = ParseHtmlTag(raw);
	// 解釈できない、許可されない、またはタグ名が許可外。どれかなら出さない
	if (!PARSED || !PARSED.allowed || !IsAllowedHtmlTagName(PARSED.name)) {
		return '';
	}

	// 閉じタグ。属性は付けない
	if (PARSED.kind === 'close') {
		return `</${PARSED.name}>`;
	}

	// 危険な属性を除いた class と style
	const SANITIZED = SanitizeHtmlAttributes(PARSED.attributes);
	// 属性文字列。style が無ければ class だけ
	const ATTRS     = HtmlAttributeString(SANITIZED.className, SANITIZED.style, `cm-md-html cm-md-html-${PARSED.name}`);
	// 自己閉じ、または閉じタグを持たないタグ。どちらかなら子を待たない
	if (PARSED.kind === 'selfClosing' || VOID_HTML_TAGS.has(PARSED.name)) {
		return `<${PARSED.name}${ATTRS}>`;
	}

	return `<${PARSED.name}${ATTRS}>`;
}

/**
 * 属性文字列を組み立てる
 * @param className - クラス
 * @param style - スタイル
 * @param extraClass - 追加クラス
 * @returns class と style を連結した属性。空なら空文字
 */
function HtmlAttributeString(className: string | undefined, style: string | undefined, extraClass: string): string {
	// 追加クラスと元の class。空のものは除く
	const CLASSES = [extraClass, className].filter(Boolean).join(' ');
	// 必ず出す class 属性
	const PARTS   = [` class="${EscapeAttribute(CLASSES)}"`];
	// style があるときだけ属性を足す
	if (style) {
		PARTS.push(` style="${EscapeAttribute(style)}"`);
	}

	return PARTS.join('');
}

/**
 * フェンスコードをトークン色付き HTML にする
 * @param code - コード
 * @param languageName - 言語
 * @returns 色クラスを付けた code の中身
 */
function HighlightCodeHtml(code: string, languageName: string): string {
	// 空のコード。span も出さない
	if (!code) {
		return '';
	}

	// ハイライトする言語。名前が無い、または未読込で読めなければ null
	const LANGUAGE = languageName ? (GetLoadedCodeLanguage(languageName) ?? RequestCodeLanguage(languageName)) : null;
	// 言語が無い。色は付けずエスケープだけ
	if (!LANGUAGE) {
		return EscapeHtml(code);
	}

	try {
		// コードの構文木
		const TREE                                                           = LANGUAGE.parser.parse(code);
		// 色を付ける範囲。ハイライトが無ければ空
		const RANGES: Array<{ from: number; to: number; className: string }> = [];
		highlightTree(TREE, EXPORT_CODE_HIGHLIGHTER, (from, to, className) => {
			// 幅があり、かつクラスがある。どちらか欠ければ色を付けない
			if (from < to && className) {
				// 1 トークンの色範囲
				RANGES.push({
					// トークンの開始
					from,
					// トークンの終了
					to,
					// 付ける色クラス
					className
				});
			}
		});
		// 構文木から色が取れなかった。別の収集へ回す
		if (RANGES.length === 0) {
			// 予備の色範囲。これも空ならエスケープだけ
			const FALLBACK = CollectCodeHighlightRanges(code, LANGUAGE);
			return FALLBACK.length > 0 ? EmitHighlighted(code, FALLBACK) : EscapeHtml(code);
		}

		return EmitHighlighted(code, RANGES);
	} catch {
		return EscapeHtml(code);
	}
}

/**
 * ハイライト範囲を span にする
 * @param code - コード
 * @param ranges - 範囲
 * @returns 範囲ごとの span を連結した HTML
 */
function EmitHighlighted(code: string, ranges: Array<{ from: number; to: number; className: string }>): string {
	// 連結中の HTML
	let html   = '';
	// 次に色なしで出す位置。範囲のあいだを埋める
	let cursor = 0;
	for (const RANGE of ranges) {
		// 色範囲の前に、色が付かない文字がある
		if (RANGE.from > cursor) {
			html += EscapeHtml(code.slice(cursor, RANGE.from));
		}

		html  += `<span class="${EscapeAttribute(RANGE.className)}">${EscapeHtml(code.slice(RANGE.from, RANGE.to))}</span>`;
		cursor = RANGE.to;
	}

	// 最後の色範囲より後に文字が残っている
	if (cursor < code.length) {
		html += EscapeHtml(code.slice(cursor));
	}

	return html;
}

/**
 * ドキュメント絶対座標でカスタム装飾を適用する
 * @param context - 変換中の構文木、装飾、画像解決
 * @param from - 開始
 * @param to - 終了
 * @returns 装飾クラスを付けた HTML
 */
function EmitDecorated(context: ExportContext, from: number, to: number): string {
	// 範囲が空、または逆順
	if (from >= to) {
		return '';
	}

	return DecorateSlice(context.state.doc.sliceString(from, to), from, context.decorationRanges);
}

/**
 * カスタム装飾をテキストへ適用する
 * @param text - 生テキスト
 * @param rules - ルール
 * @returns 装飾を反映した HTML
 */
export function DecorateText(text: string, rules: CompiledCustomDecorationRule[]): string {
	return DecorateSlice(text, 0, CollectCustomDecorationRangesFromText(text, rules, 0));
}

/**
 * スライスへ絶対座標の装飾を載せる
 * @param text - スライス
 * @param origin - スライス先頭のドキュメント座標
 * @param ranges - 装飾範囲
 * @returns スライス上の装飾を反映した HTML
 */
function DecorateSlice(text: string, origin: number, ranges: CustomDecorationRange[]): string {
	// スライスが空
	if (!text) {
		return '';
	}

	// この範囲に掛かる装飾が無い。エスケープだけする
	if (ranges.length === 0) {
		return EscapeInlineHtml(text);
	}

	/** 出さない区切り記号の範囲（始まりと終わり） */
	type HideSpan = [number, number];
	/** 装飾の範囲と付けるクラス */
	type MarkSpan = { from: number; to: number; cssClass: string };
	// スライスの終端。文書上の絶対位置
	const END                = origin + text.length;
	// 出さない区切り記号の範囲。無ければ空
	const HIDDEN: HideSpan[] = [];
	// スライスに掛かる装飾。掛かるものが無ければ空
	const MARKS: MarkSpan[]  = [];

	for (const RANGE of ranges) {
		// 幅があり、終端がスライスより後で、開始がスライス終端より前。どれか欠ければこのスライスには掛からない
		if (RANGE.from < RANGE.to && RANGE.to > origin && RANGE.from < END) {
			// このスライスに掛ける装飾
			MARKS.push({
				// 装飾の開始。文書上の位置
				from: RANGE.from,
				// 装飾の終了。文書上の位置
				to: RANGE.to,
				// 付けるクラス
				cssClass: RANGE.cssClass
			});
		}

		// 区切り記号を隠す装飾
		if (RANGE.hideDelimiters) {
			// 開始側の区切りが、本文より前にある
			if (RANGE.fullFrom < RANGE.from) {
				HIDDEN.push([RANGE.fullFrom, RANGE.from]);
			}

			// 終了側の区切りが、本文より後にある
			if (RANGE.to < RANGE.fullTo) {
				HIDDEN.push([RANGE.to, RANGE.fullTo]);
			}
		}
	}

	// 隠す区切りも、掛ける装飾も無い。両方空のときだけエスケープだけで終える
	if (HIDDEN.length === 0 && MARKS.length === 0) {
		return EscapeInlineHtml(text);
	}

	// 色や非表示が切り替わる位置。両端は必ず含む
	const POINTS = new Set<number>([origin, END]);
	for (const [HIDE_FROM, HIDE_TO] of HIDDEN) {
		// 隠す範囲がスライスに掛かる。終端が開始以前、または開始がスライス終端以降なら掛けない
		if (HIDE_TO > origin && HIDE_FROM < END) {
			POINTS.add(Math.max(HIDE_FROM, origin));
			POINTS.add(Math.min(HIDE_TO, END));
		}
	}

	for (const MARK of MARKS) {
		POINTS.add(Math.max(MARK.from, origin));
		POINTS.add(Math.min(MARK.to, END));
	}

	// 左から並べた区切り位置
	const SORTED = [...POINTS].sort((left, right) => left - right);
	// 連結中の HTML
	let html     = '';
	for (let index = 0; index < SORTED.length - 1; index += 1) {
		// この断片の開始。欠けるときはスライス先頭
		const FROM = SORTED[index] ?? origin;
		// この断片の終了。欠けるときはスライス終端
		const TO   = SORTED[index + 1] ?? END;
		// 幅が無い断片
		if (FROM >= TO) {
			continue;
		}

		// 区切り記号として隠す範囲に、この断片が丸ごと入っている
		if (HIDDEN.some(([hideFrom, hideTo]) => hideFrom <= FROM && TO <= hideTo)) {
			continue;
		}

		// この断片の HTML。あとから span で包む
		let chunk               = EscapeInlineHtml(text.slice(FROM - origin, TO - origin));
		// この断片に掛かるクラス。同じクラスは重ねない
		const CLASSES: string[] = [];
		for (const MARK of MARKS) {
			// 装飾が断片を覆い、かつ同じクラスをまだ付けていない。どちらか欠ければ足さない
			if (MARK.from <= FROM && TO <= MARK.to && !CLASSES.includes(MARK.cssClass)) {
				CLASSES.push(MARK.cssClass);
			}
		}

		for (const CSS_CLASS of CLASSES) {
			chunk = `<span class="${EscapeAttribute(CSS_CLASS)}">${chunk}</span>`;
		}

		html += chunk;
	}

	return html;
}

/**
 * SVG に script が無いか
 * @param svg - SVG
 * @returns svg 要素があり、script を含まなければ true
 */
function IsSafeSvg(svg: string): boolean {
	return /<svg[\s>]/i.test(svg) && !/<script/i.test(svg);
}
