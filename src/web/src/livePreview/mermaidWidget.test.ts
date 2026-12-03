/**
 * Mermaid フェンスの抽出、プレビューの置換、Pele による書き出し用の SVG 化を検証する
 * SVG 化は本物の Pele を Node 上で動かす。ウィジェットの描画は DOM が要るので、比較と高さの見積もりだけを見る
 * @file
 */
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectBlockDecorationEntries } from './blockWidgets';
import { MermaidWidget, BuildMermaidRenderOptions, ExtractFencedCodeInfo, ExtractFencedCodeText, IsMermaidCodeInfo, IsMermaidFencedCode, RenderMermaidSource } from './mermaidWidget';

/**
 * Mermaid 判定用の Markdown 状態を作る
 * @param doc - ドキュメント全文
 * @param cursor - カーソル位置。省略時は文書先頭
 * @returns TMS Markdown だけを載せた状態
 */
function CreateState(doc: string, cursor: number = 0): EditorState {
	return EditorState.create({
		// Mermaid ブロックを含む本文
		doc,
		// 空のキャレット。省略時は文書先頭で、その行はソース表示
		selection: EditorSelection.cursor(cursor),
		// フェンスのノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

/**
 * 構文木から、指定名の最初のノードを探す
 * @param state - 構文木を読む状態
 * @param name - 探すノード名
 * @returns 最初のノード。無ければ null
 */
function FindNode(state: EditorState, name: string) {
	// 最初に名前が一致したノード。無ければ null のまま
	let found: import('@lezer/common').SyntaxNode | null = null;
	syntaxTree(state).iterate({
		/**
		 * 指定名の最初のノードを見つけたら探索を止める
		 * @param ref - 走査中のノード
		 * @returns 見つけたとき false。それ以外は未指定で探索を続ける
		 */
		enter(ref) {
			// 指定名の最初の 1 つだけを採用し、探索を止める
			if (ref.name === name) {
				// 採用するノード。2 件目は見ない
				found = ref.node;
				return false;
			}
		}
	});
	return found;
}

describe('mermaidWidget', () => {
	it('isMermaidCodeInfo は mermaid のみ真', () => {
		expect(IsMermaidCodeInfo('mermaid')).toBe(true);
		expect(IsMermaidCodeInfo('MERMAID')).toBe(true);
		expect(IsMermaidCodeInfo('js')).toBe(false);
		expect(IsMermaidCodeInfo('')).toBe(false);
	});

	it('isMermaidCodeInfo は言語名の後ろに title: があっても先頭の言語名で判定する', () => {
		expect(IsMermaidCodeInfo('mermaid title:"フローチャート"')).toBe(true);
		expect(IsMermaidCodeInfo('  Mermaid  title:図')).toBe(true);
		expect(IsMermaidCodeInfo('mermaidjs')).toBe(false);
		expect(IsMermaidCodeInfo('title:"mermaid"')).toBe(false);
	});

	it('title: 付きの Mermaid フェンスも図に置き換え、タイトルをウィジェットへ渡す', () => {
		// タイトル付きの mermaid。Obsidian の書き方
		const DOC     = 'before\n```mermaid title:"フローチャートのサンプル"\nflowchart TB\n  A-->B\n```\nafter';
		// カーソルは文書先頭。フェンスはプレビューになる
		const STATE   = CreateState(DOC, 0);
		// MermaidWidget の装飾。無ければ未生成
		const MERMAID = CollectBlockDecorationEntries(STATE).find((entry) => entry.decoration.spec.widget instanceof MermaidWidget);
		expect(MERMAID).toBeDefined();
		// 置き換えたウィジェット
		const WIDGET = MERMAID!.decoration.spec.widget as MermaidWidget;
		expect(WIDGET.TITLE).toBe('フローチャートのサンプル');
		expect(WIDGET.SOURCE).toBe('flowchart TB\n  A-->B');
		expect(WIDGET.eq(new MermaidWidget(WIDGET.SOURCE, '別のタイトル'))).toBe(false);
	});

	it('FencedCode から info / text を抽出する', () => {
		// mermaid のフェンス。info と本文を取り出す
		const DOC   = '```mermaid\ngraph TD\n  A-->B\n```\n';
		// その構文木。選択は先頭
		const STATE = CreateState(DOC);
		// 最初のフェンス。無ければ null
		const NODE  = FindNode(STATE, 'FencedCode');
		expect(NODE).not.toBeNull();
		expect(ExtractFencedCodeInfo(STATE, NODE!)).toBe('mermaid');
		expect(ExtractFencedCodeText(STATE, NODE!)).toContain('A-->B');
		expect(IsMermaidFencedCode(STATE, NODE!)).toBe(true);
	});

	it('プレビュー時に Mermaid replace を生成する', () => {
		// 前後に本文がある mermaid。カーソルは外
		const DOC     = 'before\n```mermaid\ngraph TD\n  A-->B\n```\nafter';
		// カーソルは文書先頭。フェンスはプレビューになる
		const STATE   = CreateState(DOC, 0);
		// ブロック装飾。mermaid の replace を含む
		const ENTRIES = CollectBlockDecorationEntries(STATE);
		// MermaidWidget の装飾。無ければ未生成
		const MERMAID = ENTRIES.find((entry) => entry.decoration.spec.widget instanceof MermaidWidget);
		expect(MERMAID).toBeDefined();
		expect((MERMAID!.decoration.spec.widget as MermaidWidget).SOURCE).toContain('A-->B');
	});

	it('カーソルが Mermaid 内にあるときは replace しない', () => {
		// カーソルをフェンスの中へ置いた文書
		const DOC     = 'before\n```mermaid\ngraph TD\n  A-->B\n```\nafter';
		// カーソルは graph の位置。このフェンスはソースのまま
		const STATE   = CreateState(DOC, DOC.indexOf('graph'));
		// ブロック装飾。mermaid の replace は無い
		const ENTRIES = CollectBlockDecorationEntries(STATE);
		// MermaidWidget。見つからなければ undefined
		const MERMAID = ENTRIES.find((entry) => entry.decoration.spec.widget instanceof MermaidWidget);
		expect(MERMAID).toBeUndefined();
	});

	it('通常のコードブロックは Mermaid 置換しない', () => {
		// javascript のフェンス。mermaid にはしない
		const DOC     = '```js\nconsole.log(1)\n```\n';
		// カーソルは外。コードブロック自体は装飾され得る
		const STATE   = CreateState(DOC, 0);
		// ブロック装飾。MermaidWidget は含まない
		const ENTRIES = CollectBlockDecorationEntries(STATE);
		expect(ENTRIES.some((entry) => entry.decoration.spec.widget instanceof MermaidWidget)).toBe(false);
	});

	it('MermaidWidget は同じソースのときだけ再利用され、高さを行数から見積もる', () => {
		// 3 行の図
		const WIDGET = new MermaidWidget('graph TD\n  A-->B\n  B-->C');

		expect(WIDGET.eq(new MermaidWidget('graph TD\n  A-->B\n  B-->C'))).toBe(true);
		expect(WIDGET.eq(new MermaidWidget('graph TD\n  A-->C'))).toBe(false);
		expect(WIDGET.estimatedHeight).toBe(160);
		expect(new MermaidWidget('x\n'.repeat(100)).estimatedHeight).toBe(640);
	});

	it('描画オプションは図のリンクを http(s) だけに絞る', () => {
		expect(BuildMermaidRenderOptions().linkSchemes).toEqual(['http', 'https']);
	});
});

describe('renderMermaidSource', () => {
	it('Pele で SVG にし、ラベルの改行と太字を図の中へ残す', async () => {
		// <br> と <b> を含むラベル。Mermaid と同じ書き方
		const RESULT = await RenderMermaidSource('flowchart LR\n  A[開始<br>2行目] --> B[<b>太字</b>]');

		expect(RESULT.ok).toBe(true);
		// 成功したときの SVG。失敗なら空文字
		const SVG = RESULT.ok ? RESULT.svg : '';
		expect(SVG).toMatch(/^<svg [^>]*class="pele pele-flowchart"/);
		expect(SVG).toContain('<tspan x="0" y="-4.9">開始</tspan>');
		expect(SVG).toContain('2行目');
		expect(SVG).toContain('太字');
	});

	it('呼び出しごとに SVG 内の id 接頭辞を変え、同じ図を並べても id が重ならない', async () => {
		// 読み上げ用タイトルを持つ図。タイトルの id に接頭辞が付く
		const SOURCE = 'flowchart LR\n  accTitle: 図\n  A --> B';
		// 同じソースを 2 回描いた結果
		const FIRST  = await RenderMermaidSource(SOURCE);
		// 2 回目。接頭辞の通し番号が進む
		const SECOND = await RenderMermaidSource(SOURCE);

		// それぞれのタイトルの id。描けなければ undefined
		const FIRST_ID  = FIRST.ok ? /id="(tms-mde-mermaid-\d+)-title"/.exec(FIRST.svg)?.[1] : undefined;
		// 2 回目のタイトルの id
		const SECOND_ID = SECOND.ok ? /id="(tms-mde-mermaid-\d+)-title"/.exec(SECOND.svg)?.[1] : undefined;
		expect(FIRST_ID).toBeDefined();
		expect(SECOND_ID).toBeDefined();
		expect(FIRST_ID).not.toBe(SECOND_ID);
	});

	it('渡したフォントと大きさで測り、SVG の font 指定にも使う', async () => {
		// 本文フォントを指定した描画
		const RESULT = await RenderMermaidSource('flowchart LR\n  A --> B', { fontFamily: 'Consolas, monospace', fontSize: 20 });

		// 成功したときの SVG
		const SVG = RESULT.ok ? RESULT.svg : '';
		expect(SVG).toContain('font:20px ');
		expect(SVG).toContain('font-family:var(--pele-font,Consolas, monospace)');
	});

	it('http(s) 以外のリンクは図に残さない', async () => {
		// ftp と https のリンクを 1 つずつ持つ図
		const RESULT = await RenderMermaidSource('flowchart LR\n  A --> B\n  click A "ftp://example.com"\n  click B "https://example.com"');

		// 成功したときの SVG
		const SVG = RESULT.ok ? RESULT.svg : '';
		expect(SVG).toContain('<a href="https://example.com/"');
		expect(SVG).not.toContain('ftp://');
	});

	it('構文エラーは例外にせず、位置付きの理由を返す', async () => {
		// 矢印の先が無い図
		const RESULT = await RenderMermaidSource('flowchart LR\n  A -->');

		expect(RESULT.ok).toBe(false);
		expect(RESULT.ok ? '' : RESULT.error).toContain('Parse error on line 2');
	});

	it('空のブロックは描かずに理由を返す', async () => {
		expect(await RenderMermaidSource('  \n')).toEqual({ ok: false, error: '空の Mermaid ブロックです' });
	});
});
