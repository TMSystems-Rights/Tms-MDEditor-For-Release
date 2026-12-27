/**
 * Markdown から書き出す HTML の構造、画像、Mermaid、装飾を検証する
 * @file
 */

import { describe, expect, it } from 'vitest';
import { BuildExportCss, DecorateText, RenderExportHtml, ResolveExportMermaidFont, type ExportMermaidResult } from './renderExportHtml';
import type { MermaidRenderFont } from '../livePreview/mermaidWidget';
import { CompileCustomDecorationRules } from '../livePreview/customDecorations';
import { ResolveListNumbering } from '../livePreview/orderedListLabels';

/**
 * 成功した Mermaid 結果を返す
 * @returns 描画できた SVG
 */
async function MermaidOk(): Promise<ExportMermaidResult> {
	// 描画できた Mermaid。失敗理由は持たない
	return {
		// 成功
		ok: true,
		// 書き出す SVG。中身は固定
		svg: '<svg><g>ok</g></svg>'
	};
}

/**
 * 失敗した Mermaid 結果を返す
 * @returns 構文エラーの失敗
 */
async function MermaidError(): Promise<ExportMermaidResult> {
	// 描画できなかった Mermaid。SVG は持たない
	return {
		// 失敗
		ok: false,
		// 失敗理由。固定の構文エラー
		error: '構文エラー'
	};
}

/**
 * 画像解決失敗を返す
 * @returns 解決できない画像
 */
async function UnresolvedImage(): Promise<null> {
	return null;
}

/**
 * 固定 Data URL を返す
 * @returns テスト用の PNG Data URL
 */
async function ResolvedPng(): Promise<string> {
	return 'data:image/png;base64,abc';
}

/** 区切り文字を隠して下線クラスを付ける、テスト用の装飾ルール */
const UNDERLINE_RULE = {
	// ルール名。採番には使わない
	name: '下線',
	// 有効。無効だと書き出しに出ない
	enabled: true,
	// 区切り付きの本文を取る正規表現
	pattern: '_v(.+?)_v',
	// 区切りの _v は出さない
	hideDelimiters: true,
	// 下線用のクラス。本番の採番クラスではない
	cssClass: 'tms-underline'
};

/**
 * テスト用の共通項目を埋めて HTML を書き出す
 * @param markdown - 変換する本文
 * @param extra - 上書きするオプション。省略時はライトテーマだけを足す
 * @returns 生成した HTML 文書
 */
async function Render(markdown: string, extra: Partial<import('./renderExportHtml').RenderExportHtmlOptions> = {}): Promise<string> {
	// 共通項目に extra を重ねた書き出し。extra が同じキーを上書きする
	return RenderExportHtml({
		// 変換する本文
		markdown,
		// 文書タイトル。固定
		title: 'テスト',
		// 既定はライト。extra でダークへ変えられる
		theme: 'light',
		// ケースごとの上書き。未指定の項目は上の固定値
		...extra
	});
}

describe('renderExportHtml', () => {
	it('見出し・強調・リストをセマンティック HTML にする', async () => {
		// 見出し、強調、リスト。アウトライン用のスクリプトも含む
		const HTML = await Render('# 見出し1\n\nこれは **太字** と *斜体* です。\n\n- 一つ\n- 二つ\n');
		expect(HTML).toContain('<h1 class="cm-line cm-md-h1" id="tms-mde-h-0">見出し1</h1>');
		expect(HTML).toContain('tms-mde-export-outline');
		expect(HTML).toContain('tms-mde-export-heading-fold');
		expect(HTML).toContain('function revealEntry(entry){entry.collapsed=false;entry.parents.forEach');
		expect(HTML).toContain('source.closest("a.tms-mde-export-outline-item")');
		expect(HTML).toContain('href="#tms-mde-h-0"');
		expect(HTML).toContain('class="tms-mde-export-shell"');
		expect(HTML).toContain('id="tms-mde-export-outline-side-left"');
		expect(HTML).toMatch(/id="tms-mde-export-outline-side-right"[^>]*checked/);
		expect(HTML).toContain('<strong class="cm-md-strong">太字</strong>');
		expect(HTML).toContain('<em class="cm-md-em">斜体</em>');
		expect(HTML).toContain('<ul>');
		expect(HTML).toContain('<li>一つ</li>');
		expect(HTML).toContain('data-outline-expand');
		expect(HTML).toContain('すべて展開');
		expect(HTML).toContain('すべて折りたたむ');
		expect(HTML).not.toContain('alert');
	});

	it('テーブルを table にする', async () => {
		// 見出し行とデータ行がある表
		const HTML = await Render('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
		expect(HTML).toContain('<table class="cm-md-table">');
		expect(HTML).toContain('<th>');
		expect(HTML).toContain('A');
		expect(HTML).toContain('<td>');
		expect(HTML).toContain('1');
	});

	it('GFM 表の colspan を出す', async () => {
		// 3 列をまたぐセル。記法は colspan 属性になる
		const HTML = await Render('|   |   |   |\n| --- | --- | --- |\n| 新キャラ{colspan=3} |  |  |\n| A | B | C |\n');
		expect(HTML).toContain('colspan="3"');
		expect(HTML).toContain('新キャラ');
		expect(HTML).not.toContain('{colspan=3}');
	});

	it('GFM 表の align / valign を class にする', async () => {
		// 右寄せと上下中央。記法は class になる
		const HTML = await Render('|   |   |\n| --- | --- |\n| 100{align=right valign=middle} | 左 |\n');
		expect(HTML).toContain('class="cm-md-table-align-right cm-md-table-valign-middle"');
		expect(HTML).toContain('100');
		expect(HTML).not.toContain('{align=right');
	});

	it('GFM 表の区切り行の寄せを class にし、セルの align を優先する', async () => {
		// 区切り行で中央と右を指定した表。右の列の 2 行目だけ、セルの属性で左へ戻す
		const HTML = await Render('| A | B | C |\n| --- | :-: | --: |\n| 0 | 1 | 2 |\n| 00 | 11 | 22{align=left} |\n');
		expect(HTML).toContain('<th class="cm-md-table-align-center">');
		expect(HTML).toContain('<td class="cm-md-table-align-right">2</td>');
		expect(HTML).toContain('<td>22</td>');
		expect(HTML).toContain('<td>0</td>');
	});

	it('GFM 表の colwidths / rowheights を出す', async () => {
		// 列幅と行高。col と tr の style になる
		const HTML = await Render('| {colwidths=120,80 rowheights=32,48} |   |\n| --- | --- |\n| A | B |\n');
		expect(HTML).toContain('class="cm-md-table is-resized"');
		expect(HTML).toContain('style="width:200px"');
		expect(HTML).toContain('<col style="width:120px">');
		expect(HTML).toContain('<col style="width:80px">');
		expect(HTML).toContain('style="height:32px"');
		expect(HTML).toContain('style="height:48px"');
		expect(HTML).not.toContain('{colwidths=');
	});

	it('GFM 表に幅の指定が無い列があれば、表全体の幅を固定しない', async () => {
		// 列を追加した直後の表。2 列目の幅が空のまま残る
		const HTML = await Render('| 見出し 1{colwidths=120,} |  |\n| --- | --- |\n|  |  |\n');
		expect(HTML).toContain('<table class="cm-md-table is-resized" style="table-layout:auto"><colgroup><col style="width:120px"><col class="cm-md-table-auto-column"></colgroup>');
	});

	it('GFM 表の幅の指定が無い列には、文字の有無に関係なく最低幅の class を付ける', async () => {
		// 列を追加して、見出しを空のまま本文へ1文字だけ入れた表
		const HTML = await Render('| 見出し 1 |  |\n| --- | --- |\n|  | 1 |\n');
		expect(HTML).toContain('<table class="cm-md-table"><colgroup><col class="cm-md-table-auto-column"><col class="cm-md-table-auto-column"></colgroup>');
	});

	it('GFM 表の行マーカーを tr の class にし、マーカー自体は出さない', async () => {
		// 2 行目の 2 列目にだけ成功のマーカーを書いた表
		const HTML = await Render('| 名前 | 結果 |\n| --- | --- |\n| A | 未実施 |\n| B | 完了<tms-mark-success /> |\n');
		expect(HTML).toContain('<tr class="tms-highlight-row-success">');
		expect(HTML).toContain('<td>完了</td>');
		expect(HTML).not.toContain('tms-mark-success');
		expect(HTML).not.toContain('&lt;tms-mark');
	});

	it('フェンス無し HTML 表を出す', async () => {
		// フェンスの外の HTML 表。colspan ごと残す
		const HTML = await Render('<table>\n<tr><th colspan="2">見出し</th></tr>\n<tr><td>A</td><td>B</td></tr>\n</table>\n');
		expect(HTML).toContain('<table');
		expect(HTML).toContain('colspan="2"');
		expect(HTML).toContain('見出し');
		expect(HTML).toContain('A');
	});

	it('コールアウトを展開して出す', async () => {
		// タイトルと本体が分かれる warning
		const HTML = await Render('> [!warning] 注意\n> 本体です\n');
		expect(HTML).toContain('cm-md-callout-warning');
		expect(HTML).toContain('cm-md-callout-title');
		expect(HTML).toMatch(/cm-md-callout-title">注意<\/p>/);
		expect(HTML).toContain('cm-md-callout-body');
		expect(HTML).toContain('本体です');
		expect(HTML).not.toMatch(/cm-md-callout-title">[^<]*本体です/);
	});

	it('ハイライトと Wiki リンクを出す', async () => {
		// ハイライトと内部リンク
		const HTML = await Render('==重要== と [[内部]] です。\n');
		expect(HTML).toContain('<mark class="cm-md-highlight">重要</mark>');
		expect(HTML).toContain('<span class="cm-md-wikilink">内部</span>');
	});

	it('本文の Wiki リンクは | 右側のラベルだけ出す', async () => {
		// パスとラベル。出すのはラベルだけ
		const HTML = await Render('see [[docs/要望_009|要望_009]]\n');
		expect(HTML).toContain('<span class="cm-md-wikilink">要望_009</span>');
		expect(HTML).not.toContain('docs/要望_009');
	});

	it('表セルの Wiki リンクは \\| 右側のラベルだけ出す', async () => {
		// 表セルのエスケープした区切り。ラベルだけ出す
		const HTML = await Render('| [[docs/要望_009\\|要望_009]] |\n| --- |\n');
		expect(HTML).toContain('<span class="cm-md-wikilink">要望_009</span>');
		expect(HTML).not.toContain('docs/要望_009');
	});

	it('許可インライン HTML を残し script は出さない', async () => {
		// 許可する mark と、出さない script
		const HTML = await Render('ここは <mark>印</mark> です。\n\n<script>alert(1)</script>\n');
		expect(HTML).toContain('<mark');
		expect(HTML).toContain('印');
		expect(HTML).not.toContain('alert(1)');
		expect(HTML).not.toMatch(/<script>[\s\S]*alert/);
	});

	it('カスタム装飾の区切りを隠しクラスを付ける', async () => {
		// 下線ルール。区切りは隠し、中だけにクラスを付ける
		const HTML = await Render('これは _v下線_v です。\n', { customDecorations: [UNDERLINE_RULE] });
		expect(HTML).toContain('<span class="tms-underline">下線</span>');
		expect(HTML).not.toContain('_v下線_v');
	});

	it('YAML フロントマターを出力しない', async () => {
		// フロントマターと見出し。title は出さない
		const HTML = await Render('---\ntitle: secret\n---\n\n# 本文見出し\n');
		expect(HTML).toContain('<h1 class="cm-line cm-md-h1" id="tms-mde-h-0">本文見出し</h1>');
		expect(HTML).not.toContain('secret');
		expect(HTML).not.toContain('title:');
	});

	it('チェックボックスは disabled で出す', async () => {
		// 完了と未完了。checkbox は disabled
		const HTML = await Render('- [x] 完了\n- [ ] 未完了\n');
		expect(HTML).toContain('type="checkbox"');
		expect(HTML).toContain('disabled');
		expect(HTML).toContain('checked');
		expect(HTML).toContain('完了');
		expect(HTML).toContain('未完了');
	});

	it('番号付きリストは採番ルールのラベルを文字で書き、ブラウザの番号は使わない', async () => {
		// 第 1 階層は 3 から始まり、第 2 階層は入れ子の 2 項目
		const HTML = await Render('3. 外\n    1. 内一\n    2. 内二\n');
		expect(HTML).toContain('<ol class="cm-md-numbered-list">');
		expect(HTML).toContain('<span class="cm-md-list-number cm-md-list-label">3.</span>');
		expect(HTML).toContain('<span class="cm-md-list-number cm-md-list-label">(1)</span>');
		expect(HTML).toContain('<span class="cm-md-list-number cm-md-list-label"><span class="cm-md-list-label-text">(2)</span><span class="cm-md-list-label-ghost" aria-hidden="true">(1)</span></span>');
		expect(HTML).toContain('.cm-md-numbered-list { padding-left: 1em; list-style: none; }');
	});

	it('書き出しにも設定した採番ルールを使う', async () => {
		// 第 1 階層をカタカナの全角括弧にした書き出し
		const HTML = await RenderExportHtml({
			// 番号 2 の 1 項目
			markdown: '2. 項目\n',
			// 明暗は結果に関係しない
			theme: 'light',
			// 第 1 階層だけ変えた採番ルール。他の階層は既定
			listNumbering: ResolveListNumbering({
				// 第 1 階層。（イ）の形
				level1: {
					// カタカナ
					kind: 'katakana',
					// 全角括弧
					enclosure: 'fullwidth-paren'
				}
			})
		});
		expect(HTML).toContain('<span class="cm-md-list-number cm-md-list-label">（イ）</span>');
	});

	it('Mermaid 成功時は SVG をインライン化する', async () => {
		// 成功する描画を渡した mermaid。SVG をインライン化する
		const HTML = await Render('```mermaid\ngraph TD; A-->B\n```\n', {
			RenderMermaid: MermaidOk
		});
		expect(HTML).toContain('<figure class="cm-md-mermaid"><svg><g>ok</g></svg></figure>');
	});

	it('Mermaid の描画を省略したときは同梱の Pele で SVG にし、ダークでも色は CSS 変数に任せる', async () => {
		// 描画関数を渡さない書き出し。ダークでも SVG は同じで、色は CSS の --pele-* が決める
		const HTML = await Render('```mermaid\nflowchart LR\n  A[開始] --> B[終了]\n```\n', {
			// 暗いテーマの書き出し
			theme: 'dark'
		});
		expect(HTML).toMatch(/<figure class="cm-md-mermaid"><svg [^>]*class="pele pele-flowchart"/);
		expect(HTML).toContain('開始');
		expect(HTML).toContain('--pele-fg: var(--tms-mde-color-text);');
	});

	it('Mermaid の描画へ本文フォントと大きさを渡す', async () => {
		// 描画関数が受け取ったフォント。呼ばれなければ null
		let received: MermaidRenderFont | null = null;
		await Render('```mermaid\ngraph TD; A-->B\n```\n', {
			// 本文フォント
			editorFontFamily: 'Consolas, monospace',
			// 本文の大きさ（px）
			editorFontSize: 18,
			/**
			 * 受け取ったフォントを記録し、成功を返す
			 * @param _source - 図のソース。使わない
			 * @param font - 書き出しが渡したフォント
			 * @returns 固定の成功結果
			 */
			RenderMermaid: async (_source, font) => {
				received = font;
				return MermaidOk();
			}
		});
		expect(received).toEqual({ fontFamily: 'Consolas, monospace', fontSize: 18 });
	});

	it('Mermaid 失敗時はエラーとソースを出す', async () => {
		// 失敗する描画。エラーとソースを出す
		const HTML = await Render('```mermaid\nbroken\n```\n', {
			RenderMermaid: MermaidError
		});
		expect(HTML).toContain('cm-md-mermaid-error');
		expect(HTML).toContain('構文エラー');
		expect(HTML).toContain('broken');
	});

	it('画像解決に失敗したらプレースホルダを出す', async () => {
		// 画像が見つからないノート。プレースホルダを出す
		const HTML = await Render('![図](missing.png)\n', {
			// 解決の基準になるノート
			filePath: 'C:\\docs\\note.md',
			// 見つからない画像
			ResolveImage: UnresolvedImage
		});
		expect(HTML).toContain('cm-md-image-fallback');
		expect(HTML).toContain('missing.png');
	});

	it('画像 Data URL を埋め込む', async () => {
		// PNG の Data URL を埋め込むノート
		const HTML = await Render('![図](a.png)\n', {
			// 解決の基準になるノート
			filePath: 'C:\\docs\\note.md',
			// Data URL を返す画像
			ResolveImage: ResolvedPng
		});
		expect(HTML).toContain('src="data:image/png;base64,abc"');
		expect(HTML).toContain('alt="図"');
	});

	it('画像の解決結果を src にそのまま書く', async () => {
		// 解決結果の相対パスを src にそのまま書く
		const HTML = await Render('![図](a.png)\n', {
			// 解決の基準になるノート
			filePath: 'C:\\docs\\note.md',
			/**
			 *
			 */
			ResolveImage: async () => 'media/1.png'
		});
		expect(HTML).toContain('src="media/1.png"');
		expect(HTML).toContain('alt="図"');
	});

	it('幅付き埋め込み画像に width を付ける', async () => {
		// 幅 240 付きの埋め込み。width を style に出す
		const HTML = await Render('![[C:\\\\docs\\\\a.png|240]]\n', {
			// 解決の基準になるノート
			filePath: 'C:\\docs\\note.md',
			// Data URL を返す画像
			ResolveImage: ResolvedPng
		});
		expect(HTML).toContain('width: 240px');
		expect(HTML).toContain('is-sized');
		expect(HTML).toContain('src="data:image/png;base64,abc"');
	});

	it('段落内のソース改行を br にする', async () => {
		// 段落内の改行。強調の直後を br にする
		const HTML = await Render('太字：**太字**\n斜体：*斜体*\n打ち消し：~~打消し~~\n');
		expect(HTML).toContain('<br>');
		expect(HTML).toMatch(/太字<\/strong><br>/);
		expect(HTML).toMatch(/斜体<\/em><br>/);
		expect(HTML).toContain('打消し');
		expect(HTML).not.toMatch(/<div class="cm-editor[\s\S]*cm-md-blank/);
	});

	it('ソースの空行を HTML / PDF 用プレースホルダとして残す', async () => {
		// 空行が 1 つ。プレースホルダは 1 件
		const ONE   = await Render('一段落\n\n二段落\n');
		// 空行が 3 つ。プレースホルダは 3 件
		const THREE = await Render('一段落\n\n\n\n二段落\n');
		// 見出しの間の空行。アウトラインは出さない
		const HEADS = await Render('# 見出しA\n\n# 見出しB\n', { outline: { enabled: false } });
		expect(ONE).toContain('<p>一段落</p>');
		expect(ONE).toContain('<p>二段落</p>');
		expect(ONE.match(/class="cm-line cm-md-blank"/g)).toHaveLength(1);
		expect(THREE.match(/class="cm-line cm-md-blank"/g)).toHaveLength(3);
		expect(HEADS.match(/class="cm-line cm-md-blank"/g)).toHaveLength(1);
		expect(HEADS).toContain('<h1 class="cm-line cm-md-h1">見出しA</h1>');
		expect(HEADS).toContain('<h1 class="cm-line cm-md-h1">見出しB</h1>');
		expect(HEADS).toContain('aria-expanded","true"');
		expect(HEADS).not.toContain('localStorage.setItem("tms-mde-export-heading');
	});

	it('長い文書の末尾まで出力する', async () => {
		// 80 件の見出し。末尾が欠けると失敗
		const FILLER = Array.from({ length: 80 }, (_, index) => `## 見出し${index}\n\n本文${index} ${'あ'.repeat(40)}\n\n`).join('');
		// フィラーの後ろに、末尾だと分かる見出しと段落
		const HTML   = await Render(`${FILLER}\n\n## 終端見出しUNIQUE-EXPORT-TAIL\n\n最後の段落UNIQUE-EXPORT-END\n`);
		expect(HTML).toContain('終端見出しUNIQUE-EXPORT-TAIL');
		expect(HTML).toContain('最後の段落UNIQUE-EXPORT-END');
		expect(HTML).toMatch(/tms-mde-export-outline-item[^>]*>終端見出しUNIQUE-EXPORT-TAIL/);
	});

	it('大きなフェンスコードの後の見出しもアウトラインに入れる', async () => {
		// 80 行のフェンス。この後ろの見出しもアウトラインに入る
		const FENCE = ['```text', ...Array.from({ length: 80 }, (_, index) => `line-${index} ${'x'.repeat(40)}`), '```'].join('\n');
		// 先頭見出し、長いフェンス、その後ろの見出し
		const HTML  = await Render(`# 先頭見出し\n\n${FENCE}\n\n## フェンス後UNIQUE-OUTLINE-AFTER\n`);
		expect(HTML).toContain('id="tms-mde-h-0"');
		expect(HTML).toContain('id="tms-mde-h-1"');
		expect(HTML).toMatch(/tms-mde-export-outline-item[^>]*>フェンス後UNIQUE-OUTLINE-AFTER/);
		expect(HTML).toContain('href="#tms-mde-h-1"');
	});

	it('有効スニペットとテーマを埋め込む', async () => {
		// 出力へ埋め込むスニペット。テーマはダーク
		const SNIPPET = '.tms-custom-1-underline-nomal { text-decoration: underline; }';
		// スニペットとダークテーマを載せた HTML
		const HTML    = await Render('# A\n', {
			// 埋め込む CSS。1 件
			snippetsCss: [SNIPPET],
			// ダーク。ライトの固定値を上書きする
			theme: 'dark'
		});
		expect(HTML).toContain(SNIPPET);
		expect(HTML).toContain('tms-mde-editor-host');
		expect(HTML).toContain('tms-mde-theme-dark');
		expect(HTML).toContain('tms-mde-export');
		expect(HTML).toContain('tms-mde-body');
		expect(HTML).toContain('data-os-theme="dark"');
		expect(HTML).toContain('cm-editor tms-mde-cm-live-preview');
	});

	it('見出しにライブプレビューと同じ cm-line クラスを付ける', async () => {
		// h3。ライブプレビューと同じ cm-line を付ける
		const HTML = await Render('### 小見出し\n');
		expect(HTML).toContain('<h3 class="cm-line cm-md-h3" id="tms-mde-h-0">小見出し</h3>');
		expect(HTML).toContain('tms-mde-body tms-mde-theme-light');
		expect(HTML).not.toContain('data-os-theme');
	});

	it('Markdown 強調の内側でもカスタム装飾を付ける', async () => {
		// 強調の外側に下線ルール。内側の太字にもクラスが付く
		const HTML = await Render('_v**太字**_v\n', { customDecorations: [UNDERLINE_RULE] });
		expect(HTML).toContain('tms-underline');
		expect(HTML).toContain('太字');
		expect(HTML).not.toContain('_v');
	});

	it('HTML出力アウトラインの左右を閲覧者が切り替えられる', async () => {
		// 親子の見出し。アウトラインの左右切替を出す
		const HTML = await Render('# 見出し1\n\n## 見出し2\n', {
			outline: { enabled: true }
		});
		expect(HTML).toContain('name="tms-mde-export-outline-side"');
		expect(HTML).toContain('id="tms-mde-export-outline-side-left"');
		expect(HTML).toMatch(/id="tms-mde-export-outline-side-right"[^>]*checked/);
		expect(HTML).toContain(':has(#tms-mde-export-outline-side-left:checked)');
		expect(HTML).toContain('href="#tms-mde-h-0"');
		expect(HTML).toContain('href="#tms-mde-h-1"');
		expect(HTML).toContain('id="tms-mde-h-1"');
		expect(HTML).toContain('見出し2');
		expect(HTML).toContain('.tms-mde-export-outline { display: none !important; }');
		expect(HTML).toContain('data-outline-expand');
		expect(HTML).toContain('data-outline-collapse');
		expect(HTML).toContain('tms-mde-export-outline-fold');
		expect(HTML).toMatch(/class="tms-mde-export-outline-fold"[^>]*checked/);
		expect(HTML).toContain('tms-mde-export-outline-twist');
		expect(HTML).toContain('tms-mde-export-outline-children');
		expect(HTML).toContain('tms-mde-export-outline-guide');
		expect(HTML).toContain('content: "▼"');
		expect(HTML).toContain('content: "▶"');
		expect(HTML).toMatch(/id="tms-mde-export-outline-dock"[^>]*checked/);
		expect(HTML).toContain('tms-mde-export-outline-toggle');
		expect(HTML).toContain('tms-mde-export-outline-panel');
		expect(HTML).toContain('tms-mde-export-outline-resizer');
		expect(HTML).toContain('var widthKey="tms-mde-export-outline-width"');
		expect(HTML).toContain('resizer.addEventListener("pointerdown"');
		expect(HTML).toContain('#tms-mde-export-outline-dock:not(:checked)');
		expect(HTML).toContain('grid-template-columns: minmax(0, 1fr) 22px');
		expect(HTML).toContain('grid-template-columns: 22px minmax(0, 1fr)');
		expect(HTML).toContain('window.addEventListener("scroll",scheduleSync,{passive:true})');
		expect(HTML).toContain('aria-current","location');
		expect(HTML).toContain('expandAncestors(link)');
		expect(HTML).toContain('panel.scrollTop+=');
		expect(HTML).toContain('.tms-mde-export-outline-item.is-active');
		expect(HTML).not.toContain('<ol class="tms-mde-export-outline-list"');
		expect(HTML).toMatch(/<script>[\s\S]*data-outline-expand/);
		expect(HTML).not.toContain('alert(1)');
	});

	it('HTML出力アウトラインをオフにできる', async () => {
		// 見出しはあるがアウトラインは出さない
		const HTML = await Render('# 見出し1\n', {
			outline: { enabled: false }
		});
		expect(HTML).toContain('<h1 class="cm-line cm-md-h1">見出し1</h1>');
		expect(HTML).not.toContain('<nav class="tms-mde-export-outline"');
		expect(HTML).not.toContain('class="tms-mde-export-shell');
		expect(HTML).not.toContain('id="tms-mde-h-0"');
		expect(HTML).not.toContain('data-outline-expand');
		expect(HTML).not.toContain('id="tms-mde-export-outline-dock"');
		expect(HTML).toContain('tms-mde-export-heading-fold');
		expect(HTML).not.toContain('data-outline-expand');
	});

	it('ユーザ定義の下線・波下線ルールをクラス付きで出す', async () => {
		// 通常下線と赤い波下線。区切りは隠し、スニペットも埋める
		const HTML = await Render('_vあいうえお123abcノーマル下線_v\n_vvあいうえお123abc_v赤い波下線_vaa_vv\n', {
			// 2 種類の下線。両方有効
			customDecorations: [
				{
					// 通常下線の名前
					name: 'ノーマル下線',
					// 有効
					enabled: true,
					// _vv にはマッチしない内側
					pattern: '_v([^v].+?)_v',
					// 区切りは出さない
					hideDelimiters: true,
					// 通常下線のクラス
					cssClass: 'tms-custom-1-underline-nomal'
				},
				{
					// 波下線の名前
					name: '赤い波下線',
					// 有効
					enabled: true,
					// _vv で囲んだ内側
					pattern: '_vv(.+?)_vv',
					// 区切りは出さない
					hideDelimiters: true,
					// 赤い波下線のクラス
					cssClass: 'tms-custom-2-underline-wave-red'
				}
			],
			// 2 つのクラスの実体。出力 CSS に入る
			snippetsCss: ['.tms-custom-1-underline-nomal { text-decoration: underline; }', '.tms-custom-2-underline-wave-red { text-decoration: underline 2px wavy red; }']
		});
		expect(HTML).toContain('tms-custom-1-underline-nomal');
		expect(HTML).toContain('あいうえお123abcノーマル下線');
		expect(HTML).toContain('tms-custom-2-underline-wave-red');
		expect(HTML).toContain('赤い波下線');
		expect(HTML).toContain('tms-custom-1-underline-nomal { text-decoration: underline; }');
		expect(HTML).not.toMatch(/_vあいうえお/);
	});
});

describe('buildExportCss', () => {
	it('テーマ変数とスニペットを返す', () => {
		// ダークテーマと、1 件のスニペット
		const EXPORT_CSS = BuildExportCss({
			// ダーク。ライトの変数は使わない
			theme: 'dark',
			// 埋め込む CSS。中身が出力に残る
			snippetsCss: ['.x{}']
		});
		expect(EXPORT_CSS).toContain('.x{}');
		expect(EXPORT_CSS).toContain('--tms-mde-color-heading');
		expect(EXPORT_CSS).toContain('tms-mde-theme-dark');
		expect(EXPORT_CSS).toContain('print-color-adjust: exact');
		expect(EXPORT_CSS).toContain('max-height: none !important');
		expect(EXPORT_CSS).toContain('overflow: visible !important');
		expect(EXPORT_CSS).not.toContain('background: #ffffff !important');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline');
		expect(EXPORT_CSS).toContain('.tms-mde-export-heading-fold-hidden');
		expect(EXPORT_CSS).toContain('.tms-mde-export-heading-fold { display: none !important; }');
		expect(EXPORT_CSS).toContain(':has(#tms-mde-export-outline-side-left:checked)');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline { display: none !important; }');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-fold');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-twist');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-children');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-guide');
		expect(EXPORT_CSS).not.toContain('.tms-mde-export-outline-row::before');
		expect(EXPORT_CSS).toContain('content: "▼"');
		expect(EXPORT_CSS).toContain('content: "▶"');
		expect(EXPORT_CSS).toContain('.cm-md-blank');
		expect(EXPORT_CSS).toContain('#tms-mde-export-outline-dock:not(:checked)');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-toggle');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-panel');
		expect(EXPORT_CSS).toContain('.tms-mde-export-outline-resizer');
		expect(EXPORT_CSS).toContain('--tms-mde-export-outline-width: 300px');
	});

	it('コードブロックフォントをテーマ変数へ反映し、スニペットより前へ置く', () => {
		// コードフォントをスニペットより前へ置く CSS
		const EXPORT_CSS    = BuildExportCss({
			// ライト
			theme: 'light',
			// コード用フォント。スニペットより前に出る
			codeFontFamily: '"HackGen Console NF", monospace',
			// 同じ変数を上書きしようとするスニペット
			snippetsCss: [':root { --tms-mde-font-mono: snippet-mono; }']
		});
		// テーマ側のフォント宣言の位置。見つからなければ -1
		const FONT_INDEX    = EXPORT_CSS.indexOf('.tms-mde-export-root { --tms-mde-font-mono: "HackGen Console NF", monospace; }');
		// スニペットの位置。フォントより後ろ
		const SNIPPET_INDEX = EXPORT_CSS.indexOf('snippet-mono');
		expect(FONT_INDEX).toBeGreaterThan(-1);
		expect(SNIPPET_INDEX).toBeGreaterThan(FONT_INDEX);
	});

	it('エディタフォントとサイズをHTML出力へ反映する', () => {
		// 本文フォントと 15px。HTML 出力の変数になる
		const EXPORT_CSS = BuildExportCss({
			// ライト
			theme: 'light',
			// 本文フォント
			editorFontFamily: '"BIZ UDゴシック", sans-serif',
			// 本文サイズ。px
			editorFontSize: 15
		});
		expect(EXPORT_CSS).toContain('.tms-mde-export-root { --tms-mde-font-family: "BIZ UDゴシック", sans-serif; }');
		expect(EXPORT_CSS).toContain('.tms-mde-export .cm-editor { font-size: 15px; }');
	});

	it('画像枠線の CSS 変数を書き出す', () => {
		// 画像枠線の幅と色。ホバー分も変数にする
		const EXPORT_CSS = BuildExportCss({
			// ライト
			theme: 'light',
			// 通常とホバーの枠線
			imageBorder: {
				// 通常の太さ。px
				width: 2,
				// 通常の色
				color: '#444444',
				// ホバー時の太さ。px
				hoverWidth: 5,
				// ホバー時の色
				hoverColor: '#2563eb'
			}
		});
		expect(EXPORT_CSS).toContain('--tms-mde-image-border-width: 2px;');
		expect(EXPORT_CSS).toContain('--tms-mde-image-border-color: #444444;');
		expect(EXPORT_CSS).toContain('border: var(--tms-mde-image-border-width, 1px) solid var(--tms-mde-image-border-color, #888888)');
	});
});

describe('decorateText', () => {
	it('キャプチャグループだけを装飾する', () => {
		// 下線ルール。キャプチャだけを span にする
		const { rules: RULES } = CompileCustomDecorationRules([UNDERLINE_RULE]);
		expect(DecorateText('前 _v中_v 後', RULES)).toBe('前 <span class="tms-underline">中</span> 後');
	});

	it('ソース改行を br にする', () => {
		expect(DecorateText('1行目\n2行目', [])).toBe('1行目<br>2行目');
	});
});

describe('resolveExportMermaidFont', () => {
	it('本文フォントと大きさをそのまま使い、大きさは本文の CSS と同じく 8〜72 に丸める', () => {
		expect(ResolveExportMermaidFont('Consolas, monospace', 18.4)).toEqual({ fontFamily: 'Consolas, monospace', fontSize: 18 });
		expect(ResolveExportMermaidFont('Consolas', 100)).toEqual({ fontFamily: 'Consolas', fontSize: 72 });
	});

	it('未指定のときは書き出し CSS の既定フォントと 16px', () => {
		expect(ResolveExportMermaidFont(undefined, undefined)).toEqual({ fontFamily: '"Segoe UI", "Meiryo", sans-serif', fontSize: 16 });
		expect(ResolveExportMermaidFont('  ', Number.NaN)).toEqual({ fontFamily: '"Segoe UI", "Meiryo", sans-serif', fontSize: 16 });
	});
});
