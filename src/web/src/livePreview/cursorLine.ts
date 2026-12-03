/**
 * 選択範囲から、ソース表示する行とプレビュー装飾する行を判定する
 * 状態は持たず、渡された EditorState の選択を読むだけである
 * @file
 */
import type { EditorState } from '@codemirror/state';
import type { Text } from '@codemirror/state';

/**
 * ドキュメント位置が属する行番号を返す
 * 行境界（前行の to と次行の from が同じ）では assoc で帰属行を決める
 * @param doc - 行へ位置を解決するドキュメント
 * @param pos - ドキュメント先頭からの文字位置。範囲外は先頭行または最終行
 * @param assoc - 行境界の帰属。0 以下は前行、正は次行。省略時は次行
 * @returns 行番号。1 始まり
 */
export function LineNumberAtPosition(doc: Text, pos: number, assoc: number = 1): number {
	// 文書の先頭以前は行境界を解決しない。常に先頭行
	if (pos <= 0) {
		return 1;
	}

	// 文書の終端以降は最終行。空文書でも lines は 1 以上
	if (pos >= doc.length) {
		return doc.lines;
	}

	// 位置が属する行。行境界では lineAt の既定で次行側
	const LINE = doc.lineAt(pos);
	// 2行目以降、行頭、かつ前行側の帰属が揃ったときだけ前行を見る。どれか一つが欠けても入らない
	if (LINE.number > 1 && pos === LINE.from && assoc <= 0) {
		// 直前の行。行頭がこの行の終端と一致するか調べる
		const PREVIOUS_LINE = doc.line(LINE.number - 1);
		// 行頭が前行の終端と同じ境界なら、その前行に帰属させる
		if (pos === PREVIOUS_LINE.to) {
			return PREVIOUS_LINE.number;
		}
	}

	return LINE.number;
}

/**
 * ソース表示する行番号を集める
 * カーソル位置と、選択範囲に含まれる行が対象
 * @param state - 選択範囲を読むエディタ状態。文書の変更はしない
 * @returns ソース表示する行番号。1 始まり。選択が空ならカーソル行だけ
 */
export function CollectSourceLineNumbers(state: EditorState): Set<number> {
	// ソース表示する行番号。1始まり。選択が空ならカーソル行だけが入る
	const LINES = new Set<number>();

	for (const RANGE of state.selection.ranges) {
		// アンカー側の行番号。1始まり。空選択は assoc、範囲選択は端の外側へ帰属させる
		const ANCHOR_LINE = LineNumberAtPosition(state.doc, RANGE.anchor, RANGE.anchor === RANGE.head ? (RANGE.assoc ?? 1) : RANGE.anchor < RANGE.head ? -1 : 1);
		// ヘッド側の行番号。1始まり。空選択は assoc、範囲選択は端の外側へ帰属させる
		const HEAD_LINE   = LineNumberAtPosition(state.doc, RANGE.head, RANGE.empty ? (RANGE.assoc ?? 1) : RANGE.head >= RANGE.anchor ? 1 : -1);
		// 選択が覆う最初の行番号。1始まり
		const START       = Math.min(ANCHOR_LINE, HEAD_LINE);
		// 選択が覆う最後の行番号。1始まり。start と同じなら 1 行だけ
		const END         = Math.max(ANCHOR_LINE, HEAD_LINE);

		for (let lineNumber = START; lineNumber <= END; lineNumber += 1) {
			LINES.add(lineNumber);
		}
	}

	return LINES;
}

/**
 * 指定行をソース表示にするかを判定する
 * 選択から行集合を作り直すため、同じ判定を繰り返すときは isPreviewLineNumber を使う
 * @param state - 選択範囲を読むエディタ状態
 * @param lineNumber - 判定する行番号。1 始まり
 * @returns カーソルまたは選択がその行を含むなら true
 */
export function IsSourceLine(state: EditorState, lineNumber: number): boolean {
	return CollectSourceLineNumbers(state).has(lineNumber);
}

/**
 * 指定行がライブプレビュー装飾の対象かを判定する
 * ソース行の裏返しであり、選択の読み方は isSourceLine と同じ
 * @param state - 選択範囲を読むエディタ状態
 * @param lineNumber - 判定する行番号。1 始まり
 * @returns ソース行でなければ true
 */
export function IsPreviewLine(state: EditorState, lineNumber: number): boolean {
	return !IsSourceLine(state, lineNumber);
}

/**
 * 既に集めたソース行集合から、プレビュー行かを判定する
 * 行ごとの判定で選択を読み直さないための入口
 * @param lineNumber - 判定する行番号。1 始まり
 * @param sourceLineNumbers - collectSourceLineNumbers が返した行番号
 * @returns 集合に含まれなければ true
 */
export function IsPreviewLineNumber(lineNumber: number, sourceLineNumbers: Set<number>): boolean {
	return !sourceLineNumbers.has(lineNumber);
}

/**
 * カーソルまたは選択範囲が、行頭からリスト記号の終わりまでの範囲に触れているか判定する
 * selectionIntersectsRange と違い、空選択は範囲の両端も含める。記号の直後でもソースの記号を見せるため
 * 範囲選択は行頭で終わるものを含めない。前の行を改行まで選んだだけで、次の行の記号を戻さないため
 * @param state - 選択範囲を読むエディタ状態
 * @param from - 範囲の開始。マーカーがある行の行頭
 * @param to - 範囲の終端。リスト記号、またはタスク記法の終わり
 * @returns どれか 1 つの選択が範囲に触れていれば true
 */
export function SelectionTouchesListMarker(state: EditorState, from: number, to: number): boolean {
	return state.selection.ranges.some((range) => {
		// 空選択は、キャレットが行頭から記号の終わりまでにあれば触れている。両端も含める
		if (range.empty) {
			return range.head >= from && range.head <= to;
		}

		return range.from <= to && range.to > from;
	});
}

/**
 * 現在のカーソルまたは選択範囲が指定範囲と交差するかを判定する
 * 空選択は範囲境界を含めず、記法の直前・直後ではプレビューを維持する
 * @param state - 選択範囲を読むエディタ状態
 * @param from - 判定範囲の開始位置。to 以上なら交差しない
 * @param to - 判定範囲の終端。from 以上なら交差しない
 * @returns 空選択が範囲の内側にある、または非空選択が範囲と重なれば true
 */
export function SelectionIntersectsRange(state: EditorState, from: number, to: number): boolean {
	// 判定範囲が空なら交差しない。境界上のカーソルも対象にしない
	if (from >= to) {
		return false;
	}

	return state.selection.ranges.some((range) => {
		// 空選択は範囲の内側だけ交差とみなす。境界の from と to は含めない
		if (range.empty) {
			return range.head > from && range.head < to;
		}

		// 選択の開始。from と to の小さい方。文字位置
		const SELECTION_FROM = Math.min(range.from, range.to);
		// 選択の終端。from と to の大きい方。文字位置
		const SELECTION_TO   = Math.max(range.from, range.to);
		return SELECTION_FROM < to && SELECTION_TO > from;
	});
}
