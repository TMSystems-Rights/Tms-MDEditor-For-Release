/**
 * 文字列上の列をゴールにして、論理行単位の上下移動を行う
 * CodeMirror の goalColumn はピクセルなので使わず、本ファイルが文字列のゴールを状態として持つ
 * 折りたたみ中のコールアウトは、隠れた本文も含めてタイトル行の 1 行として数える
 * 表セルへの出入りは tableWidget に任せ、本ファイルは文書上の選択とゴールだけを更新する
 * @file
 */
import { countColumn, EditorSelection, findColumn, StateEffect, StateField, type EditorState, type Extension, type Line, type SelectionRange } from '@codemirror/state';
import type { Command, EditorView } from '@codemirror/view';
import { FindCollapsedCalloutBodyRanges } from '../livePreview/livePreviewPlugin';
import { GetTableVerticalEntryTarget, HasRenderedTableWidget, MoveActiveTableCellVertically, RestoreTableCellFocus, type TableVerticalEntryTarget } from '../livePreview/tableWidget';
import { NormalizeCaretRange } from './caretNormalize';

// ==============================================
// 文字列ゴール
// ==============================================

/**
 * 縦移動用の文字列ゴールを更新する Effect
 * CodeMirror の goalColumn はピクセルなので使わない。null はゴールを消す
 */
export const SET_VERTICAL_CHAR_GOAL_EFFECT = StateEffect.define<number | null>();

/**
 * 縦移動で維持する文字列上の列
 * 縦移動以外の選択変更で消え、select.normalize だけの更新では残す
 */
export const VERTICAL_CHAR_GOAL_FIELD = StateField.define<number | null>({
	/**
	 * ゴールの初期値は未設定にする
	 * 最初の縦移動で、その時点の文字列から決める
	 * @returns まだ縦移動していないことを示す null
	 */
	create() {
		return null;
	},
	/**
	 * 縦移動の Effect があればその列を保持し、それ以外の選択変更では消す
	 * @param value - 更新前の文字列ゴール。条件に当てはまらなければこのまま返す
	 * @param transaction - 今回のトランザクション。Effect と userEvent を見る
	 * @returns 維持する列。ゴールを消すときは null
	 */
	update(value, transaction) {
		for (const EFFECT of transaction.effects) {
			// 縦移動がゴール列を明示したとき、その値で置き換える。null の Effect はゴールを消す意味で、そのまま返す
			if (EFFECT.is(SET_VERTICAL_CHAR_GOAL_EFFECT)) {
				return EFFECT.value;
			}
		}

		// assoc 補正だけの normalize ではゴールを消さない
		if (transaction.isUserEvent('select.normalize')) {
			return value;
		}

		// 選択が変わり、かつ縦移動ではないときゴールを消す。選択変更が無い、または縦移動なら、この分岐には入らない
		if (transaction.selection && !transaction.isUserEvent('select.vertical')) {
			return null;
		}

		return value;
	}
});

// ==============================================
// 論理行の移動
// ==============================================

/**
 * ATX 見出し行頭の `#` と、その直後の空白までの長さを返す（ユーザー案の (b)）
 * @param lineText - 1 行のテキスト。`#` の連続のあとに空白が無いときは見出し接頭辞としない
 * @returns 接頭辞の文字数。見出しでなければ 0
 */
export function HeadingPrefixLength(lineText: string): number {
	// `#` の連続と直後の空白。空白が無い行は見出し接頭辞にせず、一致しなければ null
	const MATCH = /^(#+)\s/.exec(lineText);
	return MATCH ? MATCH[0].length : 0;
}

/**
 * 選択範囲の、移動方向にある端を空のキャレットにして返す
 * @param range - 折り畳す範囲。空のときは from と to が同じ
 * @param forward - true で末尾、false で先頭
 * @returns 端に置いた空の選択
 */
function RangeEnd(range: SelectionRange, forward: boolean): SelectionRange {
	return EditorSelection.cursor(forward ? range.to : range.from);
}

/**
 * キャレット位置の文字列上の列を返す
 * @param state - 列を数える文書。タブ幅は state.tabSize
 * @param range - head の位置を見る範囲
 * @returns 行頭から head までの列。タブは tabSize で数える
 */
function CharacterColumnAt(state: EditorState, range: SelectionRange): number {
	// head がある論理行。列はこの行のテキストだけで数え、タブは tabSize で広げる
	const LINE = state.doc.lineAt(range.head);
	return countColumn(LINE.text.slice(0, Math.max(0, range.head - LINE.from)), state.tabSize);
}

/**
 * 指定行と、画面上で同じ 1 行に見えている論理行の範囲を返す
 * 折りたたみ中のコールアウトは、タイトル行から隠れた本文の最終行までを 1 行とみなす
 * @param state - 折りたたみの表示を読むエディタ状態
 * @param line - 起点の論理行。タイトル行でも、隠れた本文の行でもよい
 * @returns 最初と最後の論理行。折りたたみに触れていなければ、どちらも line と同じ行
 */
function DisplayedLineSpan(state: EditorState, line: Line): { first: Line; last: Line } {
	// 画面に見えている側の行。隠れた本文から始めたときは、タイトル行まで戻る
	let first    = line;
	// 隠れた本文の最終行。折りたたみが無ければ起点の行のまま
	let last     = line;
	// 直前の走査で範囲が広がったか。広がらなくなったら終える
	let expanded = true;
	// 入れ子では、内側の範囲で広げた行が外側の範囲に触れることがあるため、広がらなくなるまで繰り返す
	while (expanded) {
		expanded = false;
		for (const RANGE of FindCollapsedCalloutBodyRanges(state, first.from, last.to)) {
			// 隠れた範囲がより上の行から始まるとき、その行まで広げる
			if (RANGE.from < first.from) {
				first    = state.doc.lineAt(RANGE.from);
				expanded = true;
			}

			// 隠れた範囲がより下の行で終わるとき、その行まで広げる
			if (RANGE.to > last.to) {
				last     = state.doc.lineAt(RANGE.to);
				expanded = true;
			}
		}
	}

	return { first, last };
}

/**
 * 論理行単位でカーソルを 1 行移動する（ソース文字位置 (a) を維持）
 * 折りたたみ中のコールアウトは 1 行として跨ぎ、着地はタイトル行にする
 * 文書の端では範囲を変えない。着地後はキャレット正規化を通す
 * @param state - 移動元の文書
 * @param range - 現在の選択。head の行から 1 行進む
 * @param forward - true で次の行、false で前の行
 * @param charGoal - 着地させたい文字列上の列。タブは tabSize で数える。負の値は 0 として扱う
 * @returns 移動後の空選択。端で動けないときは range
 */
export function MoveByDocumentLine(state: EditorState, range: SelectionRange, forward: boolean, charGoal: number): SelectionRange {
	// head の行と、画面上で同じ 1 行に見えている論理行の範囲。次に進む行番号の基準
	const SPAN          = DisplayedLineSpan(state, state.doc.lineAt(range.head));
	// 移動先の行番号（1 始まり）。下へは範囲の最後の次、上へは範囲の最初の前。文書の外になり得る
	const TARGET_NUMBER = forward ? SPAN.last.number + 1 : SPAN.first.number - 1;
	// 先頭より前、または最終行より後なら移動しない。どちらか一方でも範囲は変えない
	if (TARGET_NUMBER < 1 || TARGET_NUMBER > state.doc.lines) {
		return range;
	}

	// 着地する論理行。移動先が折りたたみの隠れた行なら、見えているタイトル行にする
	const TARGET = DisplayedLineSpan(state, state.doc.line(TARGET_NUMBER)).first;
	// 着地行での文字位置。行が短いときは行末。負のゴールは 0 として数える
	const OFFSET = findColumn(TARGET.text, Math.max(0, charGoal), state.tabSize);
	// 着地位置の空キャレット。行末の assoc は、このあと正規化が付ける
	const NEXT   = EditorSelection.cursor(TARGET.from + Math.max(0, OFFSET));
	return NormalizeCaretRange(state, NEXT) ?? NEXT;
}

/**
 * 縦移動先を決める
 * 折り返し行の中だけピクセル移動を使い、論理行を跨ぐときは文字列ゴールで着地する
 * @param view - ピクセル移動を試すエディタ
 * @param range - 移動前の範囲
 * @param forward - true で下、false で上
 * @param charGoal - 論理行を跨いだときの着地列
 * @param extend - true のとき選択を拡張する。false で範囲選択中なら、先に移動方向の端へ折り畳む
 * @returns 移動後の範囲。ピクセル移動が同じ論理行に留まったときはその結果
 */
function ResolveVerticalMove(view: EditorView, range: SelectionRange, forward: boolean, charGoal: number, extend: boolean): SelectionRange {
	// 非拡張かつ選択あり: 端へ畳んでから 1 行移動する
	const START_RANGE = !range.empty && !extend ? RangeEnd(range, forward) : range;

	// 開始位置の論理行番号（1 始まり）。ピクセル移動が同じ行に留まったかの比較に使う
	const FROM_LINE = view.state.doc.lineAt(START_RANGE.head).number;

	// 折り返し行内だけピクセル縦移動を試し、論理行を跨いだら文字列ゴールで着地する
	const MOVED = view.moveVertically(START_RANGE, forward);
	// ピクセル移動で位置が変わったときだけ、同じ論理行に留まったかを見る。動かないときは文字列ゴールへ進む
	if (MOVED.head !== START_RANGE.head) {
		// ピクセル移動後の論理行番号。開始行と同じなら折り返しの途中
		const TO_LINE = view.state.doc.lineAt(MOVED.head).number;
		// 同じ論理行の折り返し内ならピクセル移動の結果を使う。行を跨いだ結果は捨てる
		if (TO_LINE === FROM_LINE) {
			return MOVED;
		}
	}

	// ※ moveToLineBoundary は使わない（上移動失敗時に行頭へ落ちるため）
	return MoveByDocumentLine(view.state, START_RANGE, forward, charGoal);
}

/**
 * 選択を縦移動で更新する
 * 拡張でない単一選択で、移動先に描画済みの表があるときはセルへ入る
 * @param view - 移動対象のエディタ
 * @param forward - true で下、false で上
 * @param extend - true のときアンカーを維持して head だけ動かす。表セル移動はしない
 * @returns 移動または表セル移動を処理したとき true。選択もゴールも変わらないときも true
 */
function ApplyVerticalMove(view: EditorView, forward: boolean, extend: boolean): boolean {
	// 選択を拡張しておらず、かつ表セル内の縦移動が処理できたときだけここで終わる。拡張中はセル移動をせず、セルが無いときは文書の選択へ進む
	if (!extend && MoveActiveTableCellVertically(view, forward)) {
		return true;
	}

	// 移動開始時の文書と選択。ループ中はこのスナップショットの範囲を走査する
	const { state: STATE }                          = view;
	// 前回の縦移動で残している列。フィールドが無い、または縦移動以外で消えていれば null で、今回の head から取り直す
	const STORED_GOAL                               = STATE.field(VERTICAL_CHAR_GOAL_FIELD, false) ?? null;
	// 各選択範囲の移動結果。範囲が 0 件のときだけ空のまま終わる
	const RANGES                                    = [] as SelectionRange[];
	// この移動で維持する列。最初の範囲で決まり、複数選択でも同じ列を使う。未設定のままなら null
	let nextCharGoal                                = STORED_GOAL;
	// 単一選択で入る表セル。表が無い、複数選択、拡張のときは null のまま
	let tableEntry: TableVerticalEntryTarget | null = null;

	for (const [INDEX, RANGE] of STATE.selection.ranges.entries()) {
		// この範囲の着地列。保存済みが null のときだけ、今の head の列を使う。0 は行頭であり、未設定ではない
		const CHAR_GOAL = nextCharGoal === null ? CharacterColumnAt(STATE, RANGE) : nextCharGoal;
		// 最初の範囲で決めた列を、残りの範囲でも使う
		nextCharGoal    = CHAR_GOAL;
		// この範囲の移動後。表へ入るときは、あとでセルのソース位置へ差し替える
		let next        = ResolveVerticalMove(view, RANGE, forward, CHAR_GOAL, extend);
		// 拡張でなく、主選択で、かつ範囲が 1 つだけのとき表の入り口を探す。拡張、主選択以外、複数選択のどれかなら表へ入らない
		if (!extend && INDEX === STATE.selection.mainIndex && STATE.selection.ranges.length === 1) {
			// 移動前後の head から決めた表の入り口。表を跨がない移動では null
			const CANDIDATE = GetTableVerticalEntryTarget(STATE, RANGE.head, next.head, forward);
			// 入り口があり、かつその表が描画済みのときだけセルへ入る。入り口だけ、または未描画だけでは文書上の移動のまま
			if (CANDIDATE && HasRenderedTableWidget(view, CANDIDATE.tableFrom)) {
				// あとでフォーカスを戻すセル。この移動で入る表は 1 つ
				tableEntry = CANDIDATE;
				// 選択はセル内ではなく、表ウィジェットのソース位置へ置く
				next       = EditorSelection.cursor(tableEntry.sourceFrom);
			}
		}
		// 拡張しないときは移動後の範囲をそのまま積む。拡張時はアンカーを維持して head だけ動かす
		if (!extend) {
			RANGES.push(next);
			continue;
		}

		RANGES.push(EditorSelection.range(RANGE.anchor, next.head, undefined, next.bidiLevel ?? undefined, next.assoc));
	}

	// 全範囲を移したあとの選択。主選択のインデックスは維持する
	const SELECTION = EditorSelection.create(RANGES, STATE.selection.mainIndex);
	// 選択もゴール列も変わらないときは dispatch しない。どちらか一方が変わっていれば送る。戻りは処理済みの true
	if (SELECTION.eq(STATE.selection) && STORED_GOAL === nextCharGoal) {
		return true;
	}

	// 選択と文字列ゴールを同時に更新する。縦移動以外の選択変更でゴールが消えないよう userEvent を付ける
	view.dispatch({
		// 移動後の全範囲
		selection: SELECTION,
		// この移動で維持する列。null のままならゴールを消す
		effects: SET_VERTICAL_CHAR_GOAL_EFFECT.of(nextCharGoal),
		// 移動先を表示域へ入れる
		scrollIntoView: true,
		// 縦移動として記録する。ゴールを消す選択変更とは区別する
		userEvent: 'select.vertical'
	});
	// 表セルへ入る移動だったとき、描画済みセルへフォーカスを戻す。表へ入らないときは選択の更新だけで終わる
	if (tableEntry) {
		RestoreTableCellFocus(view, tableEntry.tableFrom, tableEntry.position, 0, false);
	}
	return true;
}

// ==============================================
// 移動コマンド
// ==============================================

/**
 * 見出しなど可変行高でも飛びにくい上移動コマンド
 * 文字列上の列をゴールとして維持し、表ウィジェットがあるときはセル移動を優先する
 * @param view - 移動対象のエディタ
 * @returns 移動を処理したとき true
 */
export const CURSOR_STABLE_LINE_UP: Command = (view) => ApplyVerticalMove(view, false, false);

/**
 * 見出しなど可変行高でも飛びにくい下移動コマンド
 * 文字列上の列をゴールとして維持し、表ウィジェットがあるときはセル移動を優先する
 * @param view - 移動対象のエディタ
 * @returns 移動を処理したとき true
 */
export const CURSOR_STABLE_LINE_DOWN: Command = (view) => ApplyVerticalMove(view, true, false);

/**
 * 選択を拡張しながら 1 行上へ移動するコマンド
 * 表セルへは入らない
 * @param view - 移動対象のエディタ
 * @returns 移動を処理したとき true
 */
export const SELECT_STABLE_LINE_UP: Command = (view) => ApplyVerticalMove(view, false, true);

/**
 * 選択を拡張しながら 1 行下へ移動するコマンド
 * 表セルへは入らない
 * @param view - 移動対象のエディタ
 * @returns 移動を処理したとき true
 */
export const SELECT_STABLE_LINE_DOWN: Command = (view) => ApplyVerticalMove(view, true, true);

/**
 * 縦移動の文字列ゴールを保持する Extension を返す
 * 移動コマンド自体はキーマップ側が束ねる
 * @returns verticalCharGoalField だけを含む配列
 */
export function CreateVerticalMotionExtensions(): Extension[] {
	return [VERTICAL_CHAR_GOAL_FIELD];
}
