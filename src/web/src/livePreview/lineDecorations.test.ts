/**
 * 見出し、引用、リスト、コード、コールアウトの行装飾を検証する
 * 折りたたみの上書きはテストが StateEffect で渡し、描画 DOM は作らない
 * @file
 */
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateTmsMarkdownSupport } from '../editor/createTmsMarkdown';
import { CollectSourceLineNumbers } from './cursorLine';
import { BuildDecorationSet } from './inlineDecorations';
import { CollectLineDecorationEntries, FindCalloutContainingRange, FindCollapsedCalloutContainingRange } from './lineDecorations';

/**
 * TMS Markdown 付き EditorState を生成する
 * @param doc - ドキュメント
 * @returns TMS Markdown 付き EditorState
 */
function CreateMarkdownState(doc: string): EditorState {
	return EditorState.create({
		// 行装飾を取る本文。選択は先頭
		doc,
		// 見出しや引用のノードを得る Markdown サポート
		extensions: [CreateTmsMarkdownSupport()]
	});
}

describe('lineDecorations', () => {
	it('見出し・引用・水平線・リストを含む Markdown でも DecorationSet を構築できる', () => {
		// 見出し、引用、水平線、リストが混ざる文書
		const STATE = CreateMarkdownState(['# Title', '> quote', '---', '- item one', '  - nested', '1. ordered', '- [ ] task'].join('\n'));

		expect(() => BuildDecorationSet(CollectLineDecorationEntries(STATE))).not.toThrow();
	});

	it('YAML フロントマターを水平線や Setext 見出しとして非表示にしない', () => {
		// 先頭の --- を水平線や Setext にしない文書
		const STATE        = EditorState.create({
			// フロントマターと、その後ろの見出し
			doc: ['---', 'fileClass: 問題点一覧管理票FileClass', 'プロジェクト名: TMS-MDEditor', '---', '', '# 本文'].join('\n'),
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。先頭キャレットなので 1 行目
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾。フロントマター内は空であること
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// 閉じ --- の行。4 行目
		const CLOSING_LINE = STATE.doc.line(4);
		// 開きから閉じまでの装飾。1 件も無い
		const FRONT_MATTER = ENTRIES.filter((entry) => entry.from >= STATE.doc.line(1).from && entry.from <= CLOSING_LINE.to);

		expect(FRONT_MATTER).toEqual([]);
		expect(() => BuildDecorationSet(ENTRIES)).not.toThrow();
	});

	it('カーソル行の見出しでは HeaderMark を非表示にしない', () => {
		// キャレットが見出しの中。# は隠さない
		const STATE = EditorState.create({
			// 1 行の見出し
			doc: '# Title',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。# の次
				anchor: 1,
				// 選択の終点。起点と同じなので空
				head: 1
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});

		// その行の装飾
		const ENTRIES = CollectLineDecorationEntries(STATE);
		// # を隠す範囲。0 件
		const HIDDEN  = ENTRIES.filter((entry) => entry.from === 0 && entry.to === 1);
		expect(HIDDEN.length).toBe(0);
	});

	it('箇条書き入力途中の単独ハイフンで前行を Setext 見出し表示にしない', () => {
		// 2 行目が空白付きの単独ハイフン。前行を見出しにしない
		const STATE               = EditorState.create({
			// 1 行目の本文と、入力途中の箇条書き
			doc: 'aaa\n- ',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。2 行目のハイフン側
				anchor: 5,
				// 選択の終点。起点と同じなので空
				head: 5
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その文書の行装飾
		const ENTRIES             = CollectLineDecorationEntries(STATE);
		// ハイフンの前の行
		const FIRST_LINE          = STATE.doc.line(1);
		// h2 の装飾。付いていたら失敗
		const HEADING             = ENTRIES.filter((entry) => entry.from === FIRST_LINE.from && entry.decoration.spec.class?.includes('cm-md-h2'));
		// 入力途中の箇条書きとして前行へ付けるクラス
		const PENDING_LIST_SOURCE = ENTRIES.filter((entry) => entry.from === FIRST_LINE.from && entry.decoration.spec.class?.includes('cm-md-pending-list-source'));

		expect(HEADING).toEqual([]);
		expect(PENDING_LIST_SOURCE.length).toBe(1);
	});

	it('空白なしの単独ハイフンでも前行の見出し太字を打ち消すクラスを付与する', () => {
		// 空白の無い単独ハイフン。前行の太字を打ち消す
		const STATE               = EditorState.create({
			// 1 行目の本文と、空白なしのハイフン
			doc: 'aaa\n-',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。2 行目のハイフン側
				anchor: 5,
				// 選択の終点。起点と同じなので空
				head: 5
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その文書の行装飾
		const ENTRIES             = CollectLineDecorationEntries(STATE);
		// ハイフンの前の行
		const FIRST_LINE          = STATE.doc.line(1);
		// 前行の見出し太字を打ち消すクラス
		const PENDING_LIST_SOURCE = ENTRIES.filter((entry) => entry.from === FIRST_LINE.from && entry.decoration.spec.class?.includes('cm-md-pending-list-source'));

		expect(PENDING_LIST_SOURCE.length).toBe(1);
	});

	it('複数ハイフンの Setext 見出しは従来どおり h2 として装飾する', () => {
		// ハイフン 2 つ。前行は Setext の h2
		const STATE      = EditorState.create({
			// 見出しになる本文と、下線
			doc: 'aaa\n--',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。2 行目のハイフン側
				anchor: 5,
				// 選択の終点。起点と同じなので空
				head: 5
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その文書の行装飾
		const ENTRIES    = CollectLineDecorationEntries(STATE);
		// 下線の前の行
		const FIRST_LINE = STATE.doc.line(1);
		// h2 の装飾。1 件
		const HEADING    = ENTRIES.filter((entry) => entry.from === FIRST_LINE.from && entry.decoration.spec.class?.includes('cm-md-h2'));

		expect(HEADING.length).toBe(1);
	});

	it('プレビュー行の箇条書きはマーカー文字のみ置換する', () => {
		// 2 行目のマーカーだけを widget に置換する
		const STATE        = EditorState.create({
			// 1 行目はソース、2 行目がプレビュー
			doc: '- item\n- other',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// プレビュー側の箇条書き
		const LINE2        = STATE.doc.line(2);
		// 行頭 1 文字の widget。マーカーだけ
		const PREVIEW_LINE = ENTRIES.filter((entry) => entry.from === LINE2.from && entry.to === LINE2.from + 1 && entry.decoration.spec.widget);

		expect(PREVIEW_LINE.length).toBe(1);
	});

	it('プレビュー行の TaskMarker はチェックボックス widget に置換する', () => {
		// 2 行目の完了チェックを widget にする
		const STATE        = EditorState.create({
			// 1 行目はソース、2 行目がプレビュー
			doc: '- [ ] task\n- [x] done',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// 完了タスクの行
		const LINE2        = STATE.doc.line(2);
		// [x] の範囲の widget
		const CHECKBOX     = ENTRIES.filter((entry) => entry.from === LINE2.from + 2 && entry.to === LINE2.from + 5 && entry.decoration.spec.widget);

		expect(CHECKBOX.length).toBe(1);
	});

	it('タスク行では ListMark の • を出さず ListMark〜TaskMarker 直前を隠す', () => {
		// 2 行目はタスク。箇条書きの点は出さない
		const STATE        = EditorState.create({
			// 通常の箇条書きと、未完了タスク
			doc: '- item\n- [ ] task',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// タスクの行
		const LINE2        = STATE.doc.line(2);

		// 行頭 1 文字の点。タスク行では出さない
		const BULLET_AT_LIST_MARK = ENTRIES.filter((entry) => entry.from === LINE2.from && entry.to === LINE2.from + 1 && entry.decoration.spec.widget);
		// ハイフンと空白。チェックボックスの直前まで隠す
		const HIDDEN_PREFIX       = ENTRIES.filter((entry) => entry.from === LINE2.from && entry.to === LINE2.from + 2 && !entry.decoration.spec.widget);
		// [ ] の範囲の widget
		const CHECKBOX            = ENTRIES.filter((entry) => entry.from === LINE2.from + 2 && entry.to === LINE2.from + 5 && entry.decoration.spec.widget);

		expect(BULLET_AT_LIST_MARK.length).toBe(0);
		expect(HIDDEN_PREFIX.length).toBe(1);
		expect(CHECKBOX.length).toBe(1);
	});

	it('ソース行の TaskMarker はチェックボックスに置換しない', () => {
		// キャレットは 1 行目の TaskMarker の中。その行はソース
		const STATE    = EditorState.create({
			// 未完了と完了。キャレットは 1 行目
			doc: '- [ ] task\n- [x] done',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。] の直後。1 行目がソース
				anchor: 5,
				// 選択の終点。起点と同じなので空
				head: 5
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// その文書の行装飾
		const ENTRIES  = CollectLineDecorationEntries(STATE);
		// キャレットがある行
		const LINE1    = STATE.doc.line(1);
		// [ ] の widget。ソース行では 0 件
		const CHECKBOX = ENTRIES.filter((entry) => entry.from === LINE1.from + 2 && entry.to === LINE1.from + 5 && entry.decoration.spec.widget);

		expect(CHECKBOX.length).toBe(0);
	});

	it('コールアウト行に種別クラスを付与し [!type] を隠す', () => {
		// 2 行目が warning。種別を隠し、クラスを付ける
		const STATE        = EditorState.create({
			// 通常行と warning
			doc: 'plain\n> [!warning] Caution',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// warning の行
		const LINE2        = STATE.doc.line(2);
		// 種別クラスが付いた行
		const CALLOUT_LINE = ENTRIES.filter((entry) => entry.from === LINE2.from && entry.decoration.spec.class?.includes('cm-md-callout-warning'));
		// 隠した種別。[!warning] を含む
		const HIDDEN_TYPE  = ENTRIES.filter((entry) => {
			// その装飾が隠している文字列
			const TEXT = STATE.doc.sliceString(entry.from, entry.to);
			return TEXT === '[!warning]' || TEXT.startsWith('[!warning]');
		});

		expect(CALLOUT_LINE.length).toBe(1);
		expect(HIDDEN_TYPE.length).toBeGreaterThanOrEqual(1);
	});

	it('コードブロック行はアクティブでも cm-md-fenced-code を維持する', () => {
		// バッククォート 3 つ。テンプレートと衝突しない
		const FENCE       = String.fromCharCode(96, 96, 96);
		// 前後が plain のフェンス。3 行目がコード
		const DOC         = ['plain', FENCE, 'const value = 1;', FENCE].join('\n');
		// const の位置。その 1 文字後ろをアクティブにする
		const CODE_OFFSET = DOC.indexOf('const value');
		// キャレットは外。コード行もフェンスクラス
		const PREVIEW     = EditorState.create({
			// 同じフェンス文書
			doc: DOC,
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// キャレットはコード行の中。クラスは残す
		const ACTIVE      = EditorState.create({
			// 同じフェンス文書
			doc: DOC,
			// コード行の中の空キャレット
			selection: {
				// 選択の起点。const の次
				anchor: CODE_OFFSET + 1,
				// 選択の終点。起点と同じなので空
				head: CODE_OFFSET + 1
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});

		// キャレットが外のときの行装飾
		const PREVIEW_ENTRIES = CollectLineDecorationEntries(PREVIEW, CollectSourceLineNumbers(PREVIEW));
		// キャレットがコード行のときの行装飾
		const ACTIVE_ENTRIES  = CollectLineDecorationEntries(ACTIVE, CollectSourceLineNumbers(ACTIVE));
		// コード本文の行。プレビュー側
		const PREVIEW_LINE    = PREVIEW.doc.line(3);
		// 同じ行。アクティブ側
		const ACTIVE_LINE     = ACTIVE.doc.line(3);

		expect(PREVIEW_ENTRIES.some((entry) => entry.from === PREVIEW_LINE.from && entry.decoration.spec.class?.includes('cm-md-fenced-code'))).toBe(true);
		expect(ACTIVE_ENTRIES.some((entry) => entry.from === ACTIVE_LINE.from && entry.decoration.spec.class?.includes('cm-md-fenced-code'))).toBe(true);
	});

	it('コードブロックの CodeMark はアクティブ行では隠さない', () => {
		// バッククォート 3 つ。開きの行にキャレットを置く
		const FENCE       = String.fromCharCode(96, 96, 96);
		// 開きと閉じがあるフェンス
		const DOC         = ['plain', FENCE, 'const value = 1;', FENCE].join('\n');
		// 開きフェンスの位置。その中がソース行
		const FENCE_LINE  = DOC.indexOf(FENCE);
		// 開きの行がアクティブ。CodeMark は隠さない
		const STATE       = EditorState.create({
			// 同じフェンス文書
			doc: DOC,
			// 開きフェンスの中の空キャレット
			selection: {
				// 選択の起点。開きの次
				anchor: FENCE_LINE + 1,
				// 選択の終点。起点と同じなので空
				head: FENCE_LINE + 1
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 行装飾。開きの行はソース
		const ENTRIES     = CollectLineDecorationEntries(STATE, CollectSourceLineNumbers(STATE));
		// 開きフェンスの行
		const OPENING     = STATE.doc.line(2);
		// 行全体を隠す範囲。アクティブ行では 0 件
		const HIDDEN_MARK = ENTRIES.filter((entry) => entry.from === OPENING.from && entry.to === OPENING.to);

		expect(ENTRIES.some((entry) => entry.from === OPENING.from && entry.decoration.spec.class?.includes('cm-md-fenced-code'))).toBe(true);
		expect(HIDDEN_MARK.length).toBe(0);
	});

	it('開始フェンス行と閉じフェンス行に専用クラスを付け、プレビューでは言語名とタイトルのラベルを出す', () => {
		// バッククォート 3 つ。開きに言語名とクォート付きのタイトルを書く
		const FENCE       = String.fromCharCode(96, 96, 96);
		// 2 行目が開き、4 行目が閉じ。キャレットは先頭の plain
		const STATE       = CreateMarkdownState(['plain', `${FENCE}java title:"クラスサンプル その２"`, 'class Hoge {}', FENCE].join('\n'));
		// 行装飾。フェンスはすべてプレビュー行
		const ENTRIES     = CollectLineDecorationEntries(STATE, CollectSourceLineNumbers(STATE));
		// 開きフェンスの行
		const OPENING     = STATE.doc.line(2);
		// コード本文の行
		const BODY        = STATE.doc.line(3);
		// 閉じフェンスの行
		const CLOSING     = STATE.doc.line(4);
		// 開きの行クラス。言語名の行属性も持つ
		const START_CLASS = ENTRIES.find((entry) => entry.from === OPENING.from && entry.decoration.spec.class?.includes('cm-md-fenced-code-start'));
		// 言語名とタイトルのラベル。開きの行の中の点装飾
		const LABELS      = ENTRIES.filter((entry) => entry.from === entry.to && entry.decoration.spec.widget?.LANGUAGE === 'java');
		// 開きの行で隠す範囲。``` から情報文字列の末尾まで
		const HIDDEN      = ENTRIES.filter((entry) => entry.from >= OPENING.from && entry.to <= OPENING.to && entry.from < entry.to);

		expect(START_CLASS?.decoration.spec.attributes).toEqual({ 'data-code-lang': 'java' });
		expect(ENTRIES.some((entry) => entry.from === CLOSING.from && entry.decoration.spec.class?.includes('cm-md-fenced-code-end'))).toBe(true);
		expect(ENTRIES.some((entry) => entry.from === BODY.from && /cm-md-fenced-code-(start|end)/.test(entry.decoration.spec.class ?? ''))).toBe(false);
		expect(LABELS.map((entry) => entry.from)).toEqual([OPENING.to]);
		expect(LABELS[0]?.decoration.spec.widget?.TITLE).toBe('クラスサンプル その２');
		expect(HIDDEN.map((entry) => [entry.from - OPENING.from, entry.to - OPENING.from])).toEqual([[0, 3], [3, OPENING.length]]);
		expect(() => BuildDecorationSet(ENTRIES)).not.toThrow();
	});

	it('開始フェンス行がソース表示のときは言語名ラベルを出さず、行クラスは残す', () => {
		// バッククォート 3 つ。開きの行にキャレットを置く
		const FENCE   = String.fromCharCode(96, 96, 96);
		// 開きに言語名があるフェンス
		const DOC     = ['plain', `${FENCE}bash`, 'echo 1', FENCE].join('\n');
		// 開きの行がアクティブ。``` と言語名がそのまま見える
		const STATE   = EditorState.create({
			// 同じフェンス文書
			doc: DOC,
			// 開きフェンスの中の空キャレット
			selection: {
				// 選択の起点。開きの次
				anchor: DOC.indexOf(FENCE) + 1,
				// 選択の終点。起点と同じなので空
				head: DOC.indexOf(FENCE) + 1
			},
			// フェンスのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 行装飾。開きの行はソース
		const ENTRIES = CollectLineDecorationEntries(STATE, CollectSourceLineNumbers(STATE));
		// 開きフェンスの行
		const OPENING = STATE.doc.line(2);

		expect(ENTRIES.some((entry) => entry.from === OPENING.from && entry.decoration.spec.class?.includes('cm-md-fenced-code-start'))).toBe(true);
		expect(ENTRIES.some((entry) => entry.decoration.spec.widget?.LANGUAGE === 'bash')).toBe(false);
	});

	it('言語名の無いフェンスにはラベルも行属性も付けず、閉じていないフェンスには閉じのクラスを付けない', () => {
		// バッククォート 3 つ。言語名なしで閉じない
		const FENCE       = String.fromCharCode(96, 96, 96);
		// 2 行目が開き。文書末まで閉じない
		const STATE       = CreateMarkdownState(['plain', FENCE, 'line 1', 'line 2'].join('\n'));
		// 行装飾。フェンスはすべてプレビュー行
		const ENTRIES     = CollectLineDecorationEntries(STATE, CollectSourceLineNumbers(STATE));
		// 開きフェンスの行
		const OPENING     = STATE.doc.line(2);
		// 開きの行クラス。言語名が無いので行属性は無い
		const START_CLASS = ENTRIES.find((entry) => entry.from === OPENING.from && entry.decoration.spec.class?.includes('cm-md-fenced-code-start'));

		expect(START_CLASS?.decoration.spec.attributes).toBeUndefined();
		expect(ENTRIES.some((entry) => entry.decoration.spec.widget !== undefined)).toBe(false);
		expect(ENTRIES.some((entry) => entry.decoration.spec.class?.includes('cm-md-fenced-code-end'))).toBe(false);
	});

	it('コールアウト内コードブロックの行頭 > もプレビューでは隠す', () => {
		// バッククォート 3 つ。引用の中のフェンス
		const FENCE        = String.fromCharCode(96, 96, 96);
		// コールアウトの中にフェンス。行頭の > を隠す
		const STATE        = EditorState.create({
			// 3〜5 行目がフェンス。キャレットは外
			doc: ['plain', '> [!info] info', `> ${FENCE}`, '> code line', `> ${FENCE}`].join('\n'),
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);

		// 3〜5 行目（フェンス内）の行頭 `>` が hidden replace されること
		for (const LINE_NUMBER of [3, 4, 5]) {
			// 調べる行。3 が開き、4 が本文、5 が閉じ
			const LINE   = STATE.doc.line(LINE_NUMBER);
			// 行頭 1 文字を隠す範囲。> が入る
			const HIDDEN = ENTRIES.filter((entry) => entry.from === LINE.from && entry.to === LINE.from + 1);
			expect(HIDDEN.length, `line ${LINE_NUMBER}`).toBeGreaterThanOrEqual(1);
		}
	});

	it('[!info]- は既定で本文を隠し折りたたみボタンを出す', () => {
		// バッククォート 3 つ。折りたたみコールアウトの中
		const FENCE        = String.fromCharCode(96, 96, 96);
		// - 付き。本文は既定で隠す
		const STATE        = EditorState.create({
			// タイトル行と、隠すフェンス
			doc: ['plain', '> [!info]- info', `> ${FENCE}`, '> hello', `> ${FENCE}`].join('\n'),
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// ソース表示の行。1 行目だけ
		const SOURCE_LINES = CollectSourceLineNumbers(STATE);
		// 行装飾
		const ENTRIES      = CollectLineDecorationEntries(STATE, SOURCE_LINES);
		// 折りたたみ印のあるタイトル行
		const LINE2        = STATE.doc.line(2);
		// タイトル行の折りたたみボタン
		const FOLD_WIDGET  = ENTRIES.filter((entry) => entry.from >= LINE2.from && entry.from <= LINE2.to && entry.decoration.spec.widget);
		// タイトル行末から本文を隠す widget。ブロックではない
		const COLLAPSED    = ENTRIES.filter((entry) => entry.from === LINE2.to && entry.to > LINE2.to && entry.decoration.spec.widget && entry.decoration.spec.block !== true);
		// タイトル行のクラス
		const TITLE_CLASS  = ENTRIES.filter((entry) => entry.from === LINE2.from && entry.decoration.spec.class?.includes('cm-md-callout-title'));

		expect(FOLD_WIDGET.length).toBeGreaterThanOrEqual(1);
		expect(COLLAPSED.length).toBe(1);
		expect(TITLE_CLASS.length).toBe(1);
		expect(() => BuildDecorationSet(ENTRIES)).not.toThrow();
	});

	it('折りたたみコールアウト本文内の範囲を検出する', () => {
		// - 付き。target は隠した本文の中
		const STATE       = EditorState.create({
			// 本文に target がある折りたたみコールアウト
			doc: ['plain', '> [!info]- info', '> hidden target text', '> more'].join('\n'),
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// target の開始。見つからなければ -1
		const TARGET_FROM = STATE.doc.toString().indexOf('target');
		// その範囲を含む折りたたみコールアウト。無ければ undefined
		const CALLOUT     = FindCollapsedCalloutContainingRange(STATE, TARGET_FROM, TARGET_FROM + 'target'.length);

		expect(CALLOUT?.calloutFrom).toBe(STATE.doc.line(2).from);
	});

	it('展開中コールアウト本文内の範囲を検出する', () => {
		// + 付き。本文は開いている
		const STATE       = EditorState.create({
			// タイトルにも target があるが、探すのは本文の visible target
			doc: ['plain', '> [!info]+ info target', '> visible target text', '> more'].join('\n'),
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// 本文側の visible target の開始。タイトルの target ではない
		const TARGET_FROM = STATE.doc.toString().indexOf('visible target');
		// その範囲を含むコールアウト。折りたたみ中かは見ない
		const CALLOUT     = FindCalloutContainingRange(STATE, TARGET_FROM, TARGET_FROM + 'visible target'.length);

		expect(CALLOUT?.calloutFrom).toBe(STATE.doc.line(2).from);
	});

	it('>[!success] でも > [!info] と同じ位置にトグルを置く', () => {
		// > の後ろに空白がある info
		const SPACED = EditorState.create({
			// 空白ありの折りたたみコールアウト
			doc: 'plain\n> [!info]- info\n> body\n',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});
		// > の直後に [ がある success
		const TIGHT  = EditorState.create({
			// 空白なしの折りたたみコールアウト
			doc: 'plain\n>[!success]- success\n> body\n',
			// 空の選択。カーソルがある行はソース表示
			selection: {
				// 選択の起点。文書先頭
				anchor: 0,
				// 選択の終点。起点と同じなので空
				head: 0
			},
			// 見出しやリストのノードを得る Markdown サポート
			extensions: [CreateTmsMarkdownSupport()]
		});

		// 空白ありの行装飾
		const SPACED_ENTRIES = CollectLineDecorationEntries(SPACED, CollectSourceLineNumbers(SPACED));
		// 空白なしの行装飾
		const TIGHT_ENTRIES  = CollectLineDecorationEntries(TIGHT, CollectSourceLineNumbers(TIGHT));

		// info のタイトル行
		const SPACED_LINE = SPACED.doc.line(2);
		// success のタイトル行
		const TIGHT_LINE  = TIGHT.doc.line(2);
		// 空白ありの折りたたみボタン。幅 0 の widget
		const SPACED_FOLD = SPACED_ENTRIES.find((entry) => entry.from >= SPACED_LINE.from && entry.from <= SPACED_LINE.to && entry.from === entry.to && entry.decoration.spec.widget && String(entry.decoration.spec.widget.constructor.name).includes('Fold'));
		// 空白なしの折りたたみボタン。位置を比べる
		const TIGHT_FOLD  = TIGHT_ENTRIES.find((entry) => entry.from >= TIGHT_LINE.from && entry.from <= TIGHT_LINE.to && entry.from === entry.to && entry.decoration.spec.widget && String(entry.decoration.spec.widget.constructor.name).includes('Fold'));

		expect(SPACED_FOLD).toBeDefined();
		expect(TIGHT_FOLD).toBeDefined();

		/**
		 * タイトル本文の開始オフセットを返す
		 * @param text - 行テキスト
		 * @returns タイトル本文の開始オフセット
		 */
		const TITLE_START = (text: string): number => {
			// ] と折りたたみ印と空白。見つからなければタイトル位置は -1
			const MATCH = /\][+-]?\s*/.exec(text);
			return MATCH ? MATCH.index + MATCH[0].length : -1;
		};

		expect(SPACED_FOLD!.from - SPACED_LINE.from).toBe(TITLE_START(SPACED_LINE.text));
		expect(TIGHT_FOLD!.from - TIGHT_LINE.from).toBe(TITLE_START(TIGHT_LINE.text));

		// success の種別クラスがタイトル行にある
		const SUCCESS_CLASS = TIGHT_ENTRIES.some((entry) => entry.from === TIGHT_LINE.from && entry.decoration.spec.class?.includes('cm-md-callout-success'));
		expect(SUCCESS_CLASS).toBe(true);
	});
});
