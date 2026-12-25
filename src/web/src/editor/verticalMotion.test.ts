/**
 * 見出し接頭辞の長さと、論理行単位の上下移動が文字列上の列を維持することを検証する
 * 折りたたみ中のコールアウトは、ライブプレビューの拡張を載せた状態で 1 行として跨ぐことを見る
 * ピクセル移動と表ウィジェットは持たず、EditorState 上の位置だけを見る
 * @file
 */
import { EditorState, EditorSelection } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { SET_CALLOUT_FOLD_EFFECT } from '../livePreview/calloutFold';
import { CreateLivePreviewExtensions } from '../livePreview/livePreviewPlugin';
import type { ViewMode } from '../types/app';
import { CreateTmsMarkdownSupport } from './createTmsMarkdown';
import { HeadingPrefixLength, MoveByDocumentLine } from './verticalMotion';

/** 折りたたみコールアウトを空行と本文で挟んだ文書。タイトルは 3 行目、隠れる本文は 4〜6 行目 */
const COLLAPSED_CALLOUT_LINES = ['above', '', '>[!note]- aa', '>aaa', '>bbb', '>ccc', '', 'below'];

/**
 * コールアウトの折りたたみを表示する EditorState を作る
 * @param lines - 文書の各行
 * @param viewMode - 表示モード。省略時はライブプレビュー
 * @returns Markdown の構文とライブプレビューの装飾を載せた状態。選択は文書先頭
 */
function CreateCalloutState(lines: string[], viewMode: ViewMode = 'live-preview'): EditorState {
	return EditorState.create({
		// 改行でつないだ本文
		doc: lines.join('\n'),
		// 引用のノードを得る Markdown サポートと、折りたたみの装飾
		extensions: [CreateTmsMarkdownSupport(), ...CreateLivePreviewExtensions(viewMode)]
	});
}

/**
 * 指定行の行頭から 1 行移動し、着いた行番号を返す
 * @param state - 移動元の文書
 * @param lineNumber - 起点の行番号。1 始まり
 * @param forward - true で下、false で上
 * @returns 着いた行番号。1 始まり。動けないときは起点と同じ
 */
function MovedLineNumber(state: EditorState, lineNumber: number, forward: boolean): number {
	// 列 0 で移動した結果
	const MOVED = MoveByDocumentLine(state, EditorSelection.cursor(state.doc.line(lineNumber).from), forward, 0);
	return state.doc.lineAt(MOVED.head).number;
}

describe('verticalMotion', () => {
	it('headingPrefixLength は # + 空白の長さを返す', () => {
		expect(HeadingPrefixLength('# title')).toBe(2);
		expect(HeadingPrefixLength('## title')).toBe(3);
		expect(HeadingPrefixLength('##### abc')).toBe(6);
		expect(HeadingPrefixLength('plain')).toBe(0);
	});

	it('moveByDocumentLine はソース文字位置 (a) で 1 行ずつ移動する', () => {
		// 見出しを挟む 3 行。論理行の上下で行番号だけが変わる
		const STATE = EditorState.create({
			doc: ['plain above', '# Heading One', 'plain below'].join('\n')
		});
		// 3 行目。上方向の開始位置
		const LINE3 = STATE.doc.line(3);
		// 3 行目先頭から 1 行上。列記憶は 0
		const UP1   = MoveByDocumentLine(STATE, EditorSelection.cursor(LINE3.from), false, 0);
		expect(STATE.doc.lineAt(UP1.head).number).toBe(2);

		// さらに 1 行上。1 行目に着く
		const UP2 = MoveByDocumentLine(STATE, UP1, false, 0);
		expect(STATE.doc.lineAt(UP2.head).number).toBe(1);

		// 1 行目から 1 行下。見出し行へ戻る
		const DOWN1 = MoveByDocumentLine(STATE, UP2, true, 0);
		expect(STATE.doc.lineAt(DOWN1.head).number).toBe(2);

		// さらに 1 行下。開始した 3 行目へ戻る
		const DOWN2 = MoveByDocumentLine(STATE, DOWN1, true, 0);
		expect(STATE.doc.lineAt(DOWN2.head).number).toBe(3);
	});

	it('moveByDocumentLine は短行を跨いでも文字列ゴールを維持する', () => {
		// 短い 2 行目を挟む 3 行。列 5 は短行では行末に落ちる
		const STATE = EditorState.create({
			doc: ['abcdefgh', 'xy', 'ABCDEFGH'].join('\n')
		});
		// 列 5 の起点になる 1 行目
		const LINE1 = STATE.doc.line(1);
		// 1 行目の 6 文字目。列記憶はまだ付けていない
		const FROM  = EditorSelection.cursor(LINE1.from + 5);
		// 下へ 1 行。列 5 は 2 文字の行では行末になる
		const DOWN  = MoveByDocumentLine(STATE, FROM, true, 5);
		expect(DOWN.head).toBe(STATE.doc.line(2).to);

		// 短行の次。列 5 が再び本文の中に戻る
		const AGAIN = MoveByDocumentLine(STATE, DOWN, true, 5);
		expect(AGAIN.head).toBe(STATE.doc.line(3).from + 5);
	});

	it('見出し行ではプレフィックス込みのソース位置に着地する', () => {
		// プレーン行から見出し行へ下りる文書
		const STATE = EditorState.create({
			doc: ['abcdef', '# Hello'].join('\n')
		});
		// 下りる前の 1 行目
		const LINE1 = STATE.doc.line(1);
		// 1 行目の 3 文字目。列記憶 2 で見出しへ下りる
		const FROM  = EditorSelection.cursor(LINE1.from + 2);
		// 見出し行へ 1 行下。`# ` の分だけソース位置がずれる
		const DOWN  = MoveByDocumentLine(STATE, FROM, true, 2);

		// ソース位置 (a)=2 → "# Hello" の 'H'（プレビューでは先頭に見える）
		expect(DOWN.head).toBe(STATE.doc.line(2).from + 2);
		expect(STATE.doc.sliceString(DOWN.head, DOWN.head + 1)).toBe('H');
	});

	it('選択拡張時も head から 1 行ずつ進める（空でない選択で止まらない）', () => {
		// 4 行の本文。空でない選択でも head から 1 行ずつ進む
		const STATE = EditorState.create({
			doc: ['line1', 'line2', 'line3', 'line4'].join('\n')
		});
		// 選択の anchor がある行
		const LINE1 = STATE.doc.line(1);
		// 選択の head がある行。移動の起点
		const LINE2 = STATE.doc.line(2);
		// head を 1 行進めた着地行
		const LINE3 = STATE.doc.line(3);
		// 1行目途中〜2行目途中の選択あり、head は line2
		const RANGE = EditorSelection.range(LINE1.from + 2, LINE2.from + 2);
		// 範囲そのものではなく、head の空キャレットから下へ進める
		const NEXT  = MoveByDocumentLine(STATE, EditorSelection.cursor(RANGE.head), true, 2);
		// もう 1 行下。4 行目の同じ列
		const AGAIN = MoveByDocumentLine(STATE, NEXT, true, 2);

		expect(NEXT.head).toBe(LINE3.from + 2);
		expect(AGAIN.head).toBe(STATE.doc.line(4).from + 2);
	});

	it('折りたたみ中のコールアウトは、上下どちらからも 1 回で跨ぐ', () => {
		// 3〜6 行目が 1 行に見えている文書
		const STATE = CreateCalloutState(COLLAPSED_CALLOUT_LINES);

		expect(MovedLineNumber(STATE, 2, true)).toBe(3);
		expect(MovedLineNumber(STATE, 3, true)).toBe(7);
		expect(MovedLineNumber(STATE, 7, false)).toBe(3);
		expect(MovedLineNumber(STATE, 3, false)).toBe(2);
	});

	it('隠れた本文にキャレットがあるときは、タイトル行から移動したのと同じ行へ着く', () => {
		// 本文にキャレットを置いたまま折りたたんだ場合にあたる
		const STATE = CreateCalloutState(COLLAPSED_CALLOUT_LINES);

		expect(MovedLineNumber(STATE, 5, true)).toBe(7);
		expect(MovedLineNumber(STATE, 5, false)).toBe(2);
	});

	it('展開したコールアウトとソース表示では、本文を 1 行ずつ移動する', () => {
		// 記法の既定どおり、折りたたみ中の状態
		const COLLAPSED = CreateCalloutState(COLLAPSED_CALLOUT_LINES);
		// タイトルのボタンで開いたあとの状態
		const OPENED    = COLLAPSED.update({
			effects: SET_CALLOUT_FOLD_EFFECT.of({
				// 上書きのキー。引用の開始位置
				from: COLLAPSED.doc.line(3).from,
				// 本文を表示する
				collapsed: false
			})
		}).state;
		// ソース表示。記法が折りたたみでも本文は隠れない
		const SOURCE    = CreateCalloutState(COLLAPSED_CALLOUT_LINES, 'source');

		expect(MovedLineNumber(OPENED, 3, true)).toBe(4);
		expect(MovedLineNumber(OPENED, 7, false)).toBe(6);
		expect(MovedLineNumber(SOURCE, 3, true)).toBe(4);
		expect(MovedLineNumber(SOURCE, 7, false)).toBe(6);
	});

	it('文書の端が折りたたみ中のコールアウトなら、隠れた本文へ入らず留まる', () => {
		// コールアウトだけの文書。上にも下にも行が無い
		const STATE = CreateCalloutState(['>[!note]- aa', '>aaa', '>bbb']);

		expect(MovedLineNumber(STATE, 1, true)).toBe(1);
		expect(MovedLineNumber(STATE, 1, false)).toBe(1);
	});

	it('入れ子のコールアウトも、外側が折りたたみ中なら全体を 1 行として跨ぐ', () => {
		// 外側の本文に、折りたたみ中のコールアウトを含む文書。隠れるのは 3〜6 行目
		const STATE = CreateCalloutState(['above', '>[!note]- outer', '>aaa', '>>[!tip]- inner', '>>bbb', '>>ccc', '', 'below']);

		expect(MovedLineNumber(STATE, 2, true)).toBe(7);
		expect(MovedLineNumber(STATE, 7, false)).toBe(2);
		expect(MovedLineNumber(STATE, 5, false)).toBe(1);
	});
});
