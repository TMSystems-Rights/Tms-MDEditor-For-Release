/**
 * 文書末尾への選択移動が、折り畳みと拡張でアンカーの扱いを分けることを検証する
 * キー入力は持たず、EditorState から作った選択だけを見る
 * @file
 */
import { EditorSelection, EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { CreateDocumentEndSelection } from './documentBoundary';

describe('documentBoundary', () => {
	it('Ctrl+End 用の選択は文書末尾へ折り畳む', () => {
		// 範囲選択を持つ 3 行の文書。末尾で anchor と head が揃うことを見る
		const STATE = EditorState.create({
			// 行をまたぐ本文。改行は LF
			doc: ['one', 'two', 'three'].join('\n'),
			// 1 文字目から 6 文字目までの範囲。末尾ではない
			selection: EditorSelection.range(1, 6)
		});

		// 拡張しない末尾選択。anchor は元の位置を保たない
		const SELECTION = CreateDocumentEndSelection(STATE, false);

		expect(SELECTION.main.anchor).toBe(STATE.doc.length);
		expect(SELECTION.main.head).toBe(STATE.doc.length);
		expect(STATE.doc.lineAt(SELECTION.main.head).number).toBe(3);
	});

	it('Ctrl+Shift+End 用の選択はアンカーを維持して文書末尾まで拡張する', () => {
		// 2 文字目に空のキャレットがある 3 行の文書
		const STATE = EditorState.create({
			// 行をまたぐ本文。改行は LF
			doc: ['one', 'two', 'three'].join('\n'),
			// 拡張の起点。anchor はこの位置のまま残る
			selection: EditorSelection.cursor(2)
		});

		// 拡張する末尾選択。head だけが文書長へ動く
		const SELECTION = CreateDocumentEndSelection(STATE, true);

		expect(SELECTION.main.anchor).toBe(2);
		expect(SELECTION.main.head).toBe(STATE.doc.length);
	});
});
