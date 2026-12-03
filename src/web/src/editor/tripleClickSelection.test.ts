/**
 * トリプルクリックの行選択が、行末改行を含めず、ドラッグ方向と空行で向きを変えることを検証する
 * 座標は clientX を文書位置として扱うモックビューで見る
 * @file
 */
import { EditorSelection, EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { describe, expect, it } from 'vitest';
import { SelectionForTripleClick, SelectionRangeForLine, TripleClickMouseSelectionStyle } from './tripleClickSelection';

/** 3 行のサンプル文書。行の内容は alpha、beta、gamma */
const SAMPLE = ['alpha', 'beta', 'gamma'].join('\n');

/**
 * clientX を文書位置として解釈するビューを作る
 * 実 DOM は持たず、posAndSideAtCoords だけを模す
 * @param doc - ビューが持つ文書
 * @param head - 初期キャレットの文書オフセット。未指定時は 0
 * @returns state と posAndSideAtCoords だけを持つ EditorView のモック
 */
function CreateView(doc: string, head = 0): EditorView {
	// トリプルクリックの対象文書。実 DOM は持たない
	const STATE = EditorState.create({
		// 呼び出し側の本文
		doc,
		// 初期キャレット。未指定時は文書先頭
		selection: EditorSelection.cursor(head)
	});
	// state と座標変換だけを持つビュー。描画はしない
	return {
		// ビューが持つ文書と初期キャレット
		state: STATE,
		/**
		 * clientX を文書位置として返す。assoc は常に 1 の固定値
		 * @param coords - マウス座標。x だけを文書オフセットとして使う
		 * @param coords.x - 文書オフセットとして扱う clientX
		 * @returns pos が coords.x、assoc が 1 の位置
		 */
		posAndSideAtCoords(coords: { x: number }): { pos: number; assoc: 1 } {
			// clientX を文書位置に見立てた結果。assoc は常に 1
			return {
				// 文書オフセット。coords.x をそのまま使う
				pos: coords.x,
				// 文字の右側。このモックでは変えない
				assoc: 1
			};
		}
	} as unknown as EditorView;
}

describe('tripleClickSelection', () => {
	it('論理行の内容だけを選択し、キャレットを行末へ置く', () => {
		// 3 行の文書。2 行目 beta を選ぶ
		const STATE = EditorState.create({ doc: SAMPLE });
		// 2 行目。改行は line.to の次
		const LINE  = STATE.doc.line(2);
		// 行の途中から始めた行選択。改行は含めない
		const RANGE = SelectionRangeForLine(STATE, LINE.from + 1);

		expect(RANGE.anchor).toBe(LINE.from);
		expect(RANGE.head).toBe(LINE.to);
		expect(RANGE.assoc).toBe(-1);
		expect(STATE.sliceDoc(RANGE.from, RANGE.to)).toBe('beta');
		expect(STATE.sliceDoc(RANGE.to, RANGE.to + 1)).toBe('\n');
	});

	it('最終行に改行が無いときは文書末尾までを選択する', () => {
		// 最終行に改行が無い文書
		const STATE = EditorState.create({ doc: SAMPLE });
		// 最終行 gamma
		const LINE  = STATE.doc.line(3);
		// 行末位置からの選択。文書末尾まで
		const RANGE = SelectionRangeForLine(STATE, LINE.to);

		expect(RANGE.from).toBe(LINE.from);
		expect(RANGE.to).toBe(STATE.doc.length);
		expect(STATE.sliceDoc(RANGE.from, RANGE.to)).toBe('gamma');
	});

	it('行区切りが正規化されても選択範囲に改行を含めない', () => {
		// CR+LF は LF 1 文字に正規化される文書
		const STATE = EditorState.create({ doc: 'alpha\r\nbeta' });
		// 1 行目。行末の次が正規化後の改行
		const LINE  = STATE.doc.line(1);
		// 行の途中からの選択。改行は範囲に入らない
		const RANGE = SelectionRangeForLine(STATE, 1);

		expect(STATE.sliceDoc(RANGE.from, RANGE.to)).toBe('alpha');
		expect(RANGE.to).toBe(LINE.to);
		expect(STATE.sliceDoc(LINE.to, STATE.doc.line(2).from)).toBe('\n');
	});

	it('空行のトリプルクリックは次行へキャレットを移さない', () => {
		// 2 行目が空の文書。空行の選択は次行へ進まない
		const STATE = EditorState.create({ doc: 'alpha\n\ngamma' });
		// 空行。from と to は同じ
		const LINE  = STATE.doc.line(2);
		// 空行の先頭からの選択。空のキャレットになる
		const RANGE = SelectionRangeForLine(STATE, LINE.from);

		expect(RANGE.empty).toBe(true);
		expect(RANGE.head).toBe(LINE.from);
		expect(RANGE.assoc).toBe(1);
		expect(STATE.doc.lineAt(RANGE.head).number).toBe(2);
	});

	it('同一行で位置がずれてもキャレットは行末のまま', () => {
		// 1 行目の中で開始と終了がずれても行全体になる
		const STATE = EditorState.create({ doc: SAMPLE });
		// 1 行目 alpha
		const LINE  = STATE.doc.line(1);
		// 行の後ろから前へ戻した選択。キャレットは行末
		const RANGE = SelectionForTripleClick(STATE, LINE.from + 4, LINE.from + 1);

		expect(RANGE.anchor).toBe(LINE.from);
		expect(RANGE.head).toBe(LINE.to);
		expect(STATE.sliceDoc(RANGE.from, RANGE.to)).toBe('alpha');
	});

	it('下方向のドラッグは最終行の改行を含めない', () => {
		// 1 行目から最終行へドラッグする文書
		const STATE = EditorState.create({ doc: SAMPLE });
		// ドラッグの開始行
		const FIRST = STATE.doc.line(1);
		// ドラッグの終了行。この行の改行は文書に無い
		const LAST  = STATE.doc.line(3);
		// 下方向の選択。最終行の末尾までで、改行は含めない
		const RANGE = SelectionForTripleClick(STATE, FIRST.from, LAST.from);

		expect(RANGE.anchor).toBe(FIRST.from);
		expect(RANGE.head).toBe(LAST.to);
		expect(STATE.sliceDoc(RANGE.from, RANGE.to)).toBe(SAMPLE);
	});

	it('上方向のドラッグは開始行の改行を含めない', () => {
		// 2 行目から 1 行目へ戻す文書
		const STATE  = EditorState.create({ doc: SAMPLE });
		// 選択の終点になる行
		const FIRST  = STATE.doc.line(1);
		// 選択の起点になる行。この行の改行は含めない
		const SECOND = STATE.doc.line(2);
		// 上方向の選択。2 行目の末尾から 1 行目の先頭まで
		const RANGE  = SelectionForTripleClick(STATE, SECOND.from + 1, FIRST.from);
		// 選択テキスト。末尾が改行なら失敗
		const COPIED = STATE.sliceDoc(RANGE.from, RANGE.to);

		expect(RANGE.head).toBe(FIRST.from);
		expect(RANGE.anchor).toBe(SECOND.to);
		expect(COPIED).toBe('alpha\nbeta');
		expect(COPIED.endsWith('\n')).toBe(false);
	});

	it('単クリックとダブルクリックは行選択にしない', () => {
		// 行選択にしないクリックを渡すビュー
		const VIEW = CreateView(SAMPLE);
		// 主ボタンの単クリック。detail が 3 未満
		expect(
			TripleClickMouseSelectionStyle(VIEW, {
				// 主ボタン
				button: 0,
				// クリック回数。1 回
				detail: 1
			} as MouseEvent)
		).toBeNull();
		// 主ボタンのダブルクリック
		expect(
			TripleClickMouseSelectionStyle(VIEW, {
				// 主ボタン
				button: 0,
				// クリック回数。2 回
				detail: 2
			} as MouseEvent)
		).toBeNull();
		// 副ボタンのトリプルクリック。主ボタン以外は行選択にしない
		expect(
			TripleClickMouseSelectionStyle(VIEW, {
				// 副ボタン
				button: 2,
				// クリック回数。3 回でも主ボタンでなければ無効
				detail: 3
			} as MouseEvent)
		).toBeNull();
	});

	it('トリプルクリックの選択テキストに行末改行を含めない', () => {
		// 2 行目をトリプルクリックするビュー
		const VIEW      = CreateView(SAMPLE);
		// 選択される行。改行は含めない
		const LINE      = VIEW.state.doc.line(2);
		// 主ボタンのトリプルクリック。clientX は行の途中
		const STYLE     = TripleClickMouseSelectionStyle(VIEW, {
			// 主ボタン
			button: 0,
			// クリック回数。3 回で行選択
			detail: 3,
			// 文書位置に見立てた clientX。行の途中
			clientX: LINE.from + 2,
			// 使わない縦位置
			clientY: 0
		} as MouseEvent);
		// 同じ位置での選択。Shift も拡張も無し
		const SELECTION = STYLE?.get(
			{
				// 行の途中。clientX は文書位置
				clientX: LINE.from + 2,
				// 使わない縦位置
				clientY: 0
			} as MouseEvent,
			false,
			false
		);

		expect(SELECTION?.main.head).toBe(LINE.to);
		expect(VIEW.state.sliceDoc(SELECTION!.main.from, SELECTION!.main.to)).toBe('beta');
	});

	it('Shift+トリプルクリックはクリック行の改行を含めずに拡張する', () => {
		// 初期キャレットが 1 文字目のビュー。Shift でそこから広げる
		const VIEW      = CreateView(SAMPLE, 1);
		// クリックする 2 行目。この行の改行は含めない
		const LINE      = VIEW.state.doc.line(2);
		// 主ボタンのトリプルクリック。clientX は行頭
		const STYLE     = TripleClickMouseSelectionStyle(VIEW, {
			// 主ボタン
			button: 0,
			// クリック回数。3 回
			detail: 3,
			// 文書位置に見立てた clientX。行頭
			clientX: LINE.from,
			// 使わない縦位置
			clientY: 0
		} as MouseEvent);
		// Shift 付きの選択。起点は初期キャレットのまま
		const SELECTION = STYLE?.get(
			{
				// 行頭。clientX は文書位置
				clientX: LINE.from,
				// 使わない縦位置
				clientY: 0
			} as MouseEvent,
			true,
			false
		);

		expect(SELECTION?.main.anchor).toBe(1);
		expect(SELECTION?.main.head).toBe(LINE.to);
		expect(VIEW.state.sliceDoc(SELECTION!.main.from, SELECTION!.main.to)).toBe('lpha\nbeta');
	});
});
