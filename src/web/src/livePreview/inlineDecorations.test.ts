/**
 * 強調、コード、リンクのインライン装飾が、選択中はソースのまま残ることを検証する
 * 構文木は TMS Markdown 拡張で作り、装飾文字列だけを比較する
 * @file
 */
import { syntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectSourceLineNumbers } from './cursorLine';
import { BuildDecorationSet, BuildInlineDecorationsForTest, CollectInlineDecorationEntries, CollectLinkLabelRanges, ExtractLinkUrl } from './inlineDecorations';

/**
 * TMS Markdown 付き EditorState を生成する
 * @param doc - ドキュメント
 * @returns TMS Markdown 付き EditorState
 */
function CreateMarkdownState(doc: string): EditorState {
	return EditorState.create({
		// 装飾範囲を取る本文。選択は先頭
		doc,
		// リンクと強調のノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

/**
 * 最初の Link ノードを取得する
 * @param state - エディタ状態
 * @returns 最初の Link ノード。無ければ null
 */
function FindFirstLinkNode(state: EditorState) {
	// 最初の Link。無ければ null のまま
	let linkNode: import('@lezer/common').SyntaxNode | null = null;
	syntaxTree(state).iterate({
		/**
		 * Link ノードを探索する
		 * @param ref - ノード参照
		 * @returns 子の走査を止めるとき false。続けるときは値を返さない
		 */
		enter(ref) {
			// 最初の Link だけを採用し、探索を止める
			if (ref.name === 'Link') {
				// 採用するリンク。2 件目は見ない
				linkNode = ref.node;
				return false;
			}
		}
	});
	return linkNode;
}

describe('inlineDecorations', () => {
	it('extractLinkUrl は URL を取得する', () => {
		// URL 付きの標準リンク
		const STATE     = CreateMarkdownState('[label](https://example.com/path)');
		// 最初の Link。無ければ URL は取れない
		const LINK_NODE = FindFirstLinkNode(STATE);
		expect(LINK_NODE).not.toBeNull();
		expect(ExtractLinkUrl(STATE, LINK_NODE!)).toBe('https://example.com/path');
	});

	it('extractLinkUrl は URL なし Link で空文字を返す', () => {
		// URL の無いリンク。戻りは空文字
		const STATE     = CreateMarkdownState('[label]');
		// 最初の Link。URL ノードは無い
		const LINK_NODE = FindFirstLinkNode(STATE);
		expect(LINK_NODE).not.toBeNull();
		expect(ExtractLinkUrl(STATE, LINK_NODE!)).toBe('');
	});

	it('collectLinkLabelRanges は標準リンクの表示文字範囲を返す', () => {
		// 表示文字と URL が分かれる標準リンク
		const STATE     = CreateMarkdownState('[label](https://example.com/path)');
		// 最初の Link
		const LINK_NODE = FindFirstLinkNode(STATE);
		// 表示文字の範囲。URL は含まない
		const RANGES    = CollectLinkLabelRanges(LINK_NODE!);

		expect(RANGES.map((range) => STATE.doc.sliceString(range.from, range.to))).toEqual(['label']);
	});

	it('複数行 Markdown でも DecorationSet を構築できる', () => {
		// 強調、ハイライト、内部リンクが複数行にある文書
		const STATE = CreateMarkdownState('**line1**\n*line2*\n~~line3~~\n==hi==\n[[page]]');
		expect(() => BuildInlineDecorationsForTest(STATE)).not.toThrow();
	});

	it('プレビュー行のインラインコードは CodeMark を隠し内容を装飾する', () => {
		// 1 行目はカーソル、2 行目に空白付きの java 接頭辞
		const DOC            = ['line1', 'prefix `{java} private String fileId1 = "Hoge";` suffix'].join('\n');
		// カーソルは先頭。2 行目がプレビュー
		const STATE          = EditorState.create({
			// 接頭辞の後ろに空白があるインラインコード
			doc: DOC,
			// 空のキャレット。文書先頭
			selection: { anchor: 0 },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES   = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES        = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 隠すバッククォート。開始と終了の 2 つ
		const HIDDEN_MARKS   = ENTRIES.filter((entry) => STATE.doc.sliceString(entry.from, entry.to) === '`');
		// 隠す言語接頭辞。後ろの空白まで含む
		const HIDDEN_LANG    = ENTRIES.find((entry) => STATE.doc.sliceString(entry.from, entry.to) === '{java} ');
		// コード装飾。接頭辞を含み、バッククォートは含まない
		const STYLED_CONTENT = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '{java} private String fileId1 = "Hoge";');

		expect(SOURCE_LINES).toEqual(new Set([1]));
		expect(HIDDEN_MARKS.length).toBe(2);
		expect(HIDDEN_LANG).toBeDefined();
		expect(STYLED_CONTENT).toBeDefined();
	});

	it('プレビュー行の `{java}` は直後スペースなしでも言語接頭辞を隠す', () => {
		// 接頭辞の直後に空白が無い java
		const DOC         = ['line1', 'x `{java}String a = b;` y'].join('\n');
		// カーソルは先頭。2 行目がプレビュー
		const STATE       = EditorState.create({
			// 接頭辞と本文が接しているインラインコード
			doc: DOC,
			// 空のキャレット。文書先頭
			selection: { anchor: 0 },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 文書全体のインライン装飾
		const ENTRIES     = CollectInlineDecorationEntries(STATE);
		// 隠す接頭辞。空白は含まない
		const HIDDEN_LANG = ENTRIES.find((entry) => STATE.doc.sliceString(entry.from, entry.to) === '{java}');
		// コード装飾。接頭辞を含む
		const STYLED      = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '{java}String a = b;');

		expect(HIDDEN_LANG).toBeDefined();
		expect(STYLED).toBeDefined();
	});

	it('プレビュー行は `{lang}` 直後の空白だけを隠し、接頭辞なしの先頭空白は残す', () => {
		// 接頭辞の後ろに空白が 3 つあるコード
		const WITH_LANG    = EditorState.create({
			// 言語接頭辞と、その直後の空白
			doc: 'x\n`{javascript}   const a = b;`',
			// 空のキャレット。1 行目がソース
			selection: { anchor: 0 },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 接頭辞が無く、先頭が空白のコード
		const WITHOUT_LANG = EditorState.create({
			// 先頭空白は本文の一部
			doc: 'x\n`   const a = b;`',
			// 空のキャレット。1 行目がソース
			selection: { anchor: 0 },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 接頭辞と直後の空白。隠す対象
		const HIDDEN_LANG  = CollectInlineDecorationEntries(WITH_LANG).find((entry) => WITH_LANG.doc.sliceString(entry.from, entry.to) === '{javascript}   ');
		// 接頭辞の無い先頭空白。隠れていたら失敗
		const HIDDEN_LEAD  = CollectInlineDecorationEntries(WITHOUT_LANG).find((entry) => WITHOUT_LANG.doc.sliceString(entry.from, entry.to) === '   ');
		// 先頭空白を含むコード装飾
		const STYLED_LEAD  = CollectInlineDecorationEntries(WITHOUT_LANG).find((entry) => entry.decoration.spec.class === 'cm-md-code' && WITHOUT_LANG.doc.sliceString(entry.from, entry.to) === '   const a = b;');

		expect(HIDDEN_LANG).toBeDefined();
		expect(HIDDEN_LEAD).toBeUndefined();
		expect(STYLED_LEAD).toBeDefined();
	});

	it('未知言語の `{notalang}` は接頭辞を隠さない', () => {
		// カタログに無い言語名。接頭辞は隠さない
		const DOC     = ['line1', 'x `{notalang}String a;` y'].join('\n');
		// カーソルは先頭。2 行目がプレビュー
		const STATE   = EditorState.create({
			// 未知言語の接頭辞
			doc: DOC,
			// 空のキャレット。文書先頭
			selection: { anchor: 0 },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 文書全体のインライン装飾
		const ENTRIES = CollectInlineDecorationEntries(STATE);
		// 接頭辞を隠す装飾。見つからなければ undefined
		const HIDDEN  = ENTRIES.find((entry) => STATE.doc.sliceString(entry.from, entry.to) === '{notalang}');

		expect(HIDDEN).toBeUndefined();
	});

	it('プレビュー行の標準リンクは記号を隠し表示文字をリンク装飾する', () => {
		// 2 行目の標準リンク。記号は隠し、表示文字だけを装飾する
		const STATE        = EditorState.create({
			// リンクは 2 行目
			doc: 'x\nリンク：[りんく](https://tm-systems.jp/)',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// リンクノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 表示文字のリンク装飾。URL は含まない
		const LINK_TEXT    = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-link' && STATE.doc.sliceString(entry.from, entry.to) === 'りんく');

		expect(LINK_TEXT?.decoration.spec.attributes).toEqual({ 'data-href': 'https://tm-systems.jp/' });
	});

	it('プレビュー行のリンク表示文字列内インラインコードは両方を装飾する', () => {
		// リンクの表示文字がインラインコード。両方を装飾する
		const STATE        = EditorState.create({
			// コードを表示文字にしたリンクは 2 行目
			doc: 'x\n* [`3c78a7b`](https://github.com/eslint/eslint/commit/3c78a7bff6044fd196ae3b737983e6744c6eb7c8) Chore',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// リンクとコードのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 隠すバッククォート。開始と終了
		const HIDDEN_MARKS = ENTRIES.filter((entry) => entry.decoration.spec.class === undefined && STATE.doc.sliceString(entry.from, entry.to) === '`');
		// コード装飾。バッククォートは含まない
		const CODE         = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '3c78a7b');
		// リンク装飾。バッククォートを含めた表示文字
		const LINK         = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-link' && STATE.doc.sliceString(entry.from, entry.to) === '`3c78a7b`');

		expect(HIDDEN_MARKS.length).toBe(2);
		expect(CODE).toBeDefined();
		expect(LINK?.decoration.spec.attributes).toEqual({
			'data-href': 'https://github.com/eslint/eslint/commit/3c78a7bff6044fd196ae3b737983e6744c6eb7c8'
		});
		expect(() => BuildDecorationSet(ENTRIES)).not.toThrow();
	});

	it('カーソルがインラインコード内にあるときは記法を表示しコード装飾は全体を囲む', () => {
		// カーソルを接頭辞の中へ置く 1 行。記法は隠さない
		const DOC     = 'prefix `{java} private String fileId1 = "Hoge";` suffix';
		// バッククォートを含むコード全体。装飾範囲の期待
		const INLINE  = '`{java} private String fileId1 = "Hoge";`';
		// キャレットは { の位置。この行はソース表示
		const STATE   = EditorState.create({
			// カーソルが中にあるインラインコード
			doc: DOC,
			// { の位置。空のキャレット
			selection: { anchor: DOC.indexOf('{') },
			// コードノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その行の装飾。記法は隠さない
		const ENTRIES = CollectInlineDecorationEntries(STATE);
		// バッククォートか接頭辞を隠す範囲。0 件
		const HIDDEN  = ENTRIES.filter((entry) => STATE.doc.sliceString(entry.from, entry.to) === '`' || STATE.doc.sliceString(entry.from, entry.to) === '{java}');
		// 記法全体を囲むコード装飾
		const STYLED  = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === INLINE);

		expect(HIDDEN.length).toBe(0);
		expect(STYLED).toBeDefined();
	});

	it('同じ行でもカーソル外のインライン構文はプレビューを維持する', () => {
		// 太字、コード、リンクが同じ行。キャレットは先頭
		const DOC     = '先頭 **太字** 中間 `code` 末尾 [リンク](https://example.com/long/path)';
		// キャレットは文書先頭。どの要素の中でもない
		const STATE   = EditorState.create({
			// 3 種類のインライン
			doc: DOC,
			// 空のキャレット。文書先頭
			selection: { anchor: 0 },
			// 強調とリンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その行の装飾。3 種類ともプレビュー
		const ENTRIES = CollectInlineDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-strong')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-code')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-link')).toBe(true);
	});

	it('カーソルがインラインコード内でも同じ行の他要素はプレビューを維持する', () => {
		// キャレットは code の中。太字とリンクはプレビューのまま
		const DOC     = '先頭 **太字** 中間 `code` 末尾 [リンク](https://example.com/long/path)';
		// キャレットは code の 2 文字目
		const STATE   = EditorState.create({
			// 3 種類のインライン
			doc: DOC,
			// code の中。空のキャレット
			selection: { anchor: DOC.indexOf('code') + 1 },
			// 強調とリンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その行の装飾。コードは記法付き
		const ENTRIES = CollectInlineDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-strong')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '`code`')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-link')).toBe(true);
	});

	it('カーソルと交差する要素だけソース表示し、同じ行の別要素はプレビューを維持する', () => {
		// キャレットは太字の中。コードとリンクはプレビュー
		const DOC     = '先頭 **太字** 中間 `code` 末尾 [リンク](https://example.com/long/path)';
		// キャレットは太字の 2 文字目
		const STATE   = EditorState.create({
			// 3 種類のインライン
			doc: DOC,
			// 太字の中。空のキャレット
			selection: { anchor: DOC.indexOf('太字') + 1 },
			// 強調とリンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その行の装飾。太字はソースのまま
		const ENTRIES = CollectInlineDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-strong')).toBe(false);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-code')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-link')).toBe(true);
	});

	it('複数行選択と交差する複数要素だけソース表示する', () => {
		// 選択が太字から斜体まで。取消は範囲の外
		const DOC     = '**太字**\n通常\n*斜体* と ~~取消~~';
		// 太字の先頭から斜体の途中まで
		const STATE   = EditorState.create({
			// 3 行。取消は 3 行目の後半
			doc: DOC,
			// 複数行の選択。空のキャレットではない
			selection: {
				// 選択の起点。太字の先頭
				anchor: DOC.indexOf('太字'),
				// 選択の終点。斜体の途中
				head: DOC.indexOf('斜体') + 1
			},
			// 強調のノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 範囲と交差した要素はソース、取消はプレビュー
		const ENTRIES = CollectInlineDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-strong')).toBe(false);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-em')).toBe(false);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-strike')).toBe(true);
	});

	it('リンク内コードのカーソルでは親リンクはソース表示し内側コードは記法付きで装飾する', () => {
		// リンク内コードにキャレット。別コードはプレビュー
		const DOC     = '[`3c78a7b`](https://example.com/very/long/url) と `別コード`';
		// キャレットはリンク内コードの途中
		const STATE   = EditorState.create({
			// 親リンクと、その外のコード
			doc: DOC,
			// ハッシュの途中。空のキャレット
			selection: { anchor: DOC.indexOf('3c78a7b') + 1 },
			// リンクとコードのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 親リンクはソース、内側コードは記法付き、別コードは中身だけ
		const ENTRIES = CollectInlineDecorationEntries(STATE);

		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-link')).toBe(false);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '`3c78a7b`')).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class === 'cm-md-code' && STATE.doc.sliceString(entry.from, entry.to) === '別コード')).toBe(true);
	});

	it('プレビュー行の ==ハイライト== は記号を隠し内容を装飾する', () => {
		// 2 行目のハイライト。記号は隠し、中身を装飾する
		const STATE        = EditorState.create({
			// ハイライトは 2 行目
			doc: 'x\nsee ==marked== here',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// ハイライトノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 隠す == 。開始と終了
		const MARKS        = ENTRIES.filter((entry) => STATE.doc.sliceString(entry.from, entry.to) === '==');
		// 中身のハイライト装飾
		const CONTENT      = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-highlight' && STATE.doc.sliceString(entry.from, entry.to) === 'marked');

		expect(MARKS.length).toBe(2);
		expect(CONTENT).toBeDefined();
	});

	it('プレビュー行の [[内部リンク]] は括弧を隠しリンク風に装飾する', () => {
		// 2 行目の内部リンク。括弧は隠し、ページ名を装飾する
		const STATE        = EditorState.create({
			// 内部リンクは 2 行目
			doc: 'x\ngo [[Page Name]] now',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 内部リンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 隠す括弧。開始 [[ と終了 ]]
		const BRACKETS     = ENTRIES.filter((entry) => {
			// その装飾が隠している文字列
			const TEXT = STATE.doc.sliceString(entry.from, entry.to);
			return TEXT === '[[' || TEXT === ']]';
		});
		// ページ名のリンク装飾
		const PAGE = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-wikilink' && STATE.doc.sliceString(entry.from, entry.to) === 'Page Name');

		expect(BRACKETS.length).toBe(2);
		expect(PAGE).toBeDefined();
	});

	it('本文の [[path|label]] はラベルだけを表示する', () => {
		// パスとラベル。見えるのはラベルだけ
		const STATE        = EditorState.create({
			// ラベル付き内部リンクは 2 行目
			doc: 'x\nsee [[docs/要望_009|要望_009]] now',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 内部リンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 見えるリンク装飾。ラベルだけ
		const VISIBLE      = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-wikilink');
		// 隠すパスと区切り。ラベルは含まない
		const HIDDEN_PATH  = ENTRIES.find((entry) => STATE.doc.sliceString(entry.from, entry.to) === 'docs/要望_009|');

		expect(VISIBLE).toBeDefined();
		expect(STATE.doc.sliceString(VISIBLE!.from, VISIBLE!.to)).toBe('要望_009');
		expect(HIDDEN_PATH).toBeDefined();
	});

	it('本文の [[path\\|label]] もラベルだけを表示する', () => {
		// エスケープした区切り。見えるのはラベルだけ
		const STATE        = EditorState.create({
			// エスケープした区切りの内部リンクは 2 行目
			doc: 'x\nsee [[docs/要望_009\\|要望_009]] now',
			// 空のキャレット。1 行目がソース
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 内部リンクのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// プレビュー行の装飾
		const ENTRIES      = CollectInlineDecorationEntries(STATE, SOURCE_LINES);
		// 見えるリンク装飾。ラベルだけ
		const VISIBLE      = ENTRIES.find((entry) => entry.decoration.spec.class === 'cm-md-wikilink');

		expect(VISIBLE).toBeDefined();
		expect(STATE.doc.sliceString(VISIBLE!.from, VISIBLE!.to)).toBe('要望_009');
		expect(ENTRIES.some((entry) => STATE.doc.sliceString(entry.from, entry.to) === 'docs/要望_009\\|')).toBe(true);
	});
});
