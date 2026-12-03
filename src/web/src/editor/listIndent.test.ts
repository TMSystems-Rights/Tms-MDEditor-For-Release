/**
 * リストのインデントと番号の振り直し、タスクマーカー直後へのキャレット移動を検証する
 * 描画は持たず、コマンド適用後の行テキストと選択位置だけを見る
 * @file
 */
import { EditorState, type StateCommand } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { DEDENT_LIST_ITEM, INDENT_LIST_ITEM, ParseListLine, TaskMarkerPrefixLength } from './listIndent';

/**
 * コマンドを 1 回適用し、dispatch 後の状態を返す
 * dispatch が呼ばれないときは、渡した状態をそのまま返す
 * @param state - 適用前の文書
 * @param command - 適用するコマンド。カーソルは state の選択を使う
 * @returns dispatch されたあとの状態。未適用なら state と同じ
 */
function ApplyCommand(state: EditorState, command: StateCommand): EditorState {
	// dispatch されるまで入力のまま。呼ばれなければこの状態を返す
	let next = state;
	// カーソルは state の選択。dispatch は次の状態へ置き換えるだけ
	command({
		// 適用前の文書
		state,
		/**
		 * コマンドが渡したトランザクションを、次の状態として保持する
		 * @param transaction - コマンドが適用しようとしたトランザクション
		 */
		dispatch: (transaction) => {
			// コマンドが適用したあとの状態。未呼び出しなら next は入力のまま
			next = transaction.state;
		}
	});
	return next;
}

/**
 * 指定行の先頭にカーソルを置いた EditorState を作る
 * タブ幅は 4。Markdown 言語は付けない
 * @param lines - 改行でつなぐ行
 * @param lineNumber - カーソルを置く行番号。1 始まり。行頭のオフセットに anchor と head を置く
 * @returns タブ幅 4 の状態
 */
function CreateListState(lines: string[], lineNumber: number): EditorState {
	// 行を LF でつないだ本文。末尾改行は付けない
	const DOC  = lines.join('\n');
	// 指定行の先頭オフセット。1 行目は 0、それ以外は直前までの長さに改行 1 文字を足す
	const HEAD = lines.slice(0, lineNumber - 1).join('\n').length + (lineNumber > 1 ? 1 : 0);

	return EditorState.create({
		// 上でつないだ本文
		doc: DOC,
		// 指定行の先頭にある空キャレット
		selection: {
			// 選択の起点。行頭
			anchor: HEAD,
			// 主カーソル。行頭と同じ位置
			head: HEAD
		},
		// タブ幅 4。Markdown 言語は付けない
		extensions: [EditorState.tabSize.of(4)]
	});
}

describe('listIndent', () => {
	it('parseListLine は番号付き・箇条書きを解析する', () => {
		expect(ParseListLine('1. item')?.isOrdered).toBe(true);
		expect(ParseListLine('  2. nested')?.indent).toBe('  ');
		expect(ParseListLine('- bullet')?.bullet).toBe('-');
		expect(ParseListLine('plain')).toBeNull();
	});

	it('taskMarkerPrefixLength は [ ] / [x] と直後空白の長さを返す', () => {
		expect(TaskMarkerPrefixLength('[ ] task')).toBe(4);
		expect(TaskMarkerPrefixLength('[x] done')).toBe(4);
		expect(TaskMarkerPrefixLength('[X] done')).toBe(4);
		expect(TaskMarkerPrefixLength('plain')).toBe(0);
	});

	it('Tab で番号付きリストをインデントすると新階層の連番になる（兄弟なしなら 1）', () => {
		// 2 行目をインデントする番号付きリスト。ネストの兄弟は無い
		const STATE = CreateListState(['1. aa', '2. bb'], 2);
		// インデント後。2 行目は新しい階層の 1 になる
		const NEXT  = ApplyCommand(STATE, INDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('    1. bb');
	});

	it('Tab で既存のネスト兄弟がある場合は次番号で付番する', () => {
		// 4 行目をさらにインデントする。同じ深さの次番号がある
		const STATE = CreateListState(['1. qq', '    1. qq1', '        1. qq2-1', '    2. qq2-2', '2. bb'], 4);
		// インデント後。4 行目は深い階層の 2 になる
		const NEXT  = ApplyCommand(STATE, INDENT_LIST_ITEM);

		expect(NEXT.doc.line(4).text).toBe('        2. qq2-2');
		expect(NEXT.doc.line(5).text).toBe('2. bb');
	});

	it('Shift+Tab で親階層の連番へ戻し、両階層の後続番号を振り直す', () => {
		// 2 行目を親階層へ戻す。後続の番号も振り直す
		const STATE = CreateListState(['1. aa', '    2. bb', '    3. cc', '2. dd'], 2);
		// デデント後。2 行目は親の 2 になる
		const NEXT  = ApplyCommand(STATE, DEDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('2. bb');
		expect(NEXT.doc.line(3).text).toBe('    2. cc');
		expect(NEXT.doc.line(4).text).toBe('3. dd');
	});

	it('Shift+Tab でネスト先頭の 1. を親階層へ移す', () => {
		// ネスト先頭の 1. を親へ移す。残った兄弟は 1 から振り直す
		const STATE = CreateListState(['1. aa', '    1. bb', '    2. cc', '2. dd'], 2);
		// デデント後。移した行は親の 2 になる
		const NEXT  = ApplyCommand(STATE, DEDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('2. bb');
		expect(NEXT.doc.line(3).text).toBe('    1. cc');
		expect(NEXT.doc.line(4).text).toBe('3. dd');
	});

	it('Tab 後のキャレットは - [ ] の直後（本文先頭）に置く', () => {
		// 2 行目の未チェック項目をインデントする
		const STATE = CreateListState(['- [ ] parent', '- [ ] child'], 2);
		// インデント後。キャレットはマーカー直後へ寄る
		const NEXT  = ApplyCommand(STATE, INDENT_LIST_ITEM);
		// キャレットを見る 2 行目
		const LINE  = NEXT.doc.line(2);
		// 主カーソルの文書オフセット
		const HEAD  = NEXT.selection.main.head;

		expect(LINE.text).toBe('    - [ ] child');
		expect(LINE.text.slice(0, HEAD - LINE.from)).toBe('    - [ ] ');
		expect(LINE.text.slice(HEAD - LINE.from)).toBe('child');
	});

	it('Shift+Tab 後のキャレットも - [ ] の直後に置く', () => {
		// ネストしたチェック済み項目を親階層へ戻す
		const STATE = CreateListState(['- [ ] parent', '    - [x] child'], 2);
		// デデント後。チェックは [x] のまま
		const NEXT  = ApplyCommand(STATE, DEDENT_LIST_ITEM);
		// キャレットを見る 2 行目
		const LINE  = NEXT.doc.line(2);
		// 主カーソルの文書オフセット
		const HEAD  = NEXT.selection.main.head;

		expect(LINE.text).toBe('- [x] child');
		expect(LINE.text.slice(0, HEAD - LINE.from)).toBe('- [x] ');
		expect(LINE.text.slice(HEAD - LINE.from)).toBe('child');
	});

	it('Tab は、直前の兄弟の本文がタブ幅より右から始まるときは本文の開始位置まで深くする', () => {
		// 番号 41 の本文は 5 桁目から始まる。タブ幅 4 だけでは 41 の子にならない
		const STATE = CreateListState(['41.  aa', '42.  bb'], 2);
		// インデント後。2 行目は 5 桁インデントした 41 の子
		const NEXT  = ApplyCommand(STATE, INDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('     1.  bb');
	});

	it('Shift+Tab は、タブ幅の倍数でない位置の子も親と同じ位置へ戻す', () => {
		// 5 桁インデントした 41 の子
		const STATE = CreateListState(['41.  aa', '     1.  bb'], 2);
		// デデント後。親と同じ 0 桁の 42
		const NEXT  = ApplyCommand(STATE, DEDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('42.  bb');
	});

	it('振り直しで番号の桁数が増えるときは、記号の後ろの空白を減らして本文の開始位置を保つ', () => {
		// 2 行目を深くすると、後続の 10 が 9 に、9 の前にあった番号が詰まる。逆に戻すと 9 が 10 になる
		const STATE = CreateListState(['8.  aa', '    1.  bb', '9.  cc', '    1.  dd'], 2);
		// デデント後。2 行目は 9、後続の 9 は 10 になり、空白を 1 つ減らす
		const NEXT  = ApplyCommand(STATE, DEDENT_LIST_ITEM);

		expect(NEXT.doc.line(2).text).toBe('9.  bb');
		expect(NEXT.doc.line(3).text).toBe('10. cc');
		expect(NEXT.doc.line(4).text).toBe('    1.  dd');
	});
});
