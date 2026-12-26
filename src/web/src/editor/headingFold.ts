/**
 * 見出し単位の折りたたみ範囲と、見出しガターのマーカーを持つ
 * 折りたたみ状態の保存先は呼び出し側が持ち、本ファイルは構文木から範囲を作り、渡された位置か見出しのキーを折りたたみへ戻す
 * @file
 */
import { codeFolding, ensureSyntaxTree, foldEffect, foldedRanges, foldState, syntaxTree, unfoldEffect } from '@codemirror/language';
import { EditorSelection, RangeSet, RangeSetBuilder, type EditorState, type Extension, type StateEffect } from '@codemirror/state';
import { EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';

/** ATX または Setext の見出しノード名。キャプチャは見出しレベル 1 から 6 */
const HEADING_NODE_PATTERN  = /^(?:ATXHeading|SetextHeading)([1-6])$/;
/** 文書全体の構文木を待つ上限（ms）。超えたら、その時点の構文木で範囲を作る */
const FULL_PARSE_TIMEOUT_MS = 200;

/**
 * 折りたたんだ見出しを、文書位置ではなく見出しのレベルと文言で表すキー
 * 見出しより前の本文が書き換わって位置がずれても、同じ見出しを指せる。表示位置の保存と、外部変更の再読込で使う
 */
export type CollapsedHeadingKey = {
	/** 見出しレベル。1 から 6 */
	level: number;
	/** 見出しの文言。# や Setext の下線を除き、連続する空白を 1 つにまとめる。記号だけの見出しは空文字 */
	text: string;
	/** レベルと文言が同じ見出しの中で、文書の先頭から何番目か。0 から数える */
	occurrence: number;
};

/**
 * 見出し本文の折りたたみ範囲
 * 見出し行自身は含めず、次の同レベル以上の見出しの手前までを畳む
 */
export type HeadingFoldRange = {
	/** 見出しノード先頭の文書オフセット。同じ文書の中で折りたたみを引き継ぐときのキーに使う */
	headingFrom: number;
	/** 見出しレベル。1 から 6 */
	level: number;
	/** 見出しの文言。CollapsedHeadingKey の text と同じ規則で揃える */
	text: string;
	/** レベルと文言が同じ見出しの中での番号。本文が空の見出しも数える。0 から */
	occurrence: number;
	/** 折りたたむ本文の先頭（含む）。見出しノードの直後 */
	from: number;
	/** 折りたたむ本文の末尾（含まない）。次の境界の改行は含めない */
	to: number;
};

/**
 * 見出し折りたたみ拡張の通知先
 * 未指定のコールバックは呼ばない
 */
type HeadingFoldExtensionOptions = {
	/** 折りたたみ状態が変わったときに呼ぶ。未指定時は通知しない */
	onFoldChange?: (view: EditorView) => void;
};

// ==============================================
// 折りたたみ範囲
// ==============================================

/**
 * Markdown 構文木から、見出しごとの本文折りたたみ範囲を作る
 * 本文が空の見出しは範囲に含めない。ただし、同じ見出しの番号には数える
 * @param state - 構文木を持つ文書。折りたたみ後でも文書全体を解析してから範囲を決める
 * @returns 文書順の折りたたみ範囲。見出しが無いときは空配列
 */
export function CollectHeadingFoldRanges(state: EditorState): HeadingFoldRange[] {
	// 文書順の見出し。本文が空でも一旦集め、範囲を作る段で落とす
	const HEADINGS: Array<{ headingFrom: number; headingTo: number; level: number; text: string; occurrence: number }> = [];
	// レベルと文言ごとに、ここまでに見つけた見出しの数。同じ見出しが複数あるときの番号に使う
	const OCCURRENCES                                                                                                  = new Map<string, number>();
	// 折りたたみ後は表示範囲外の構文解析が省略されるため、保存・復元でも文書全体を明示的に解析する
	const TREE                                                                                                         = ensureSyntaxTree(state, state.doc.length, FULL_PARSE_TIMEOUT_MS) ?? syntaxTree(state);
	// 構文木の走査位置。見出し名のノードだけを集める
	const CURSOR                                                                                                       = TREE.cursor();
	do {
		// 見出しノード名に一致したレベル。ATX でも Setext でも、名前が違えば null
		const MATCH = HEADING_NODE_PATTERN.exec(CURSOR.name);
		// 見出しでないノードは範囲の材料にしない
		if (!MATCH) continue;
		// 見出しレベル。1 から 6。キャプチャの数字
		const LEVEL      = Number(MATCH[1]);
		// 見出しの文言。記号を除き、空白をまとめたもの
		const TEXT       = HeadingText(state, CURSOR.node);
		// 同じレベルと文言の見出しを数える表のキー
		const COUNT_KEY  = HeadingCountKey(LEVEL, TEXT);
		// 同じレベルと文言で、この見出しより前にある数。初めて出た見出しは 0
		const OCCURRENCE = OCCURRENCES.get(COUNT_KEY) ?? 0;
		OCCURRENCES.set(COUNT_KEY, OCCURRENCE + 1);
		// 見出しの位置、レベル、文言、番号。本文の終わりは後段で決める
		HEADINGS.push({
			// 見出しノード先頭（文書オフセット）。同じ文書の中での折りたたみのキー
			headingFrom: CURSOR.from,
			// 見出しノード末尾（文書オフセット、含まない）
			headingTo: CURSOR.to,
			// 見出しレベル。1 から 6
			level: LEVEL,
			// 記号を除いた文言。保存するキーの一部
			text: TEXT,
			// 同じレベルと文言の中での番号。0 から
			occurrence: OCCURRENCE
		});
	} while (CURSOR.next());

	return HEADINGS.flatMap((heading, index) => {
		// 本文の終わり（文字）。同レベル以上の次の見出しが無ければ文書末尾
		let nextBoundary = state.doc.length;
		for (let nextIndex = index + 1; nextIndex < HEADINGS.length; nextIndex += 1) {
			// 同レベルか、より上位の見出しが次の境界。より深い見出しは本文に含めるので境界にしない
			if (HEADINGS[nextIndex].level <= heading.level) {
				// 次の境界は、その見出しの先頭。本文はその手前まで
				nextBoundary = HEADINGS[nextIndex].headingFrom;
				break;
			}
		}

		// 折りたたむ本文の先頭（文字、含む）。見出しノードの直後で、見出し行自体は含めない
		const FROM = heading.headingTo;
		// 本文の末尾（文字、含まない）。文書末尾以外は、次の見出し直前の改行を含めない
		const TO   = nextBoundary < state.doc.length ? Math.max(FROM, nextBoundary - state.lineBreak.length) : state.doc.length;
		// 本文が空なら範囲を作らない
		if (FROM >= TO) return [];
		return [
			// この見出しの折りたたみ範囲
			{
				// 見出しノード先頭（文書オフセット）
				headingFrom: heading.headingFrom,
				// 見出しレベル。1 から 6
				level: heading.level,
				// 記号を除いた文言
				text: heading.text,
				// 同じレベルと文言の中での番号
				occurrence: heading.occurrence,
				// 折りたたむ本文の先頭（文字、含む）
				from: FROM,
				// 折りたたむ本文の末尾（文字、含まない）
				to: TO
			}
		];
	});
}

/**
 * 現在折りたたまれている見出しの文書位置を返す
 * 同じ文書の中で折りたたみを引き継ぐとき（ペインの追加など）に使う。保存には GetCollapsedHeadingKeys を使う
 * @param state - 折りたたみ状態を持つ文書
 * @returns 折りたたみ中の見出し先頭オフセット。無いときは空配列
 */
export function GetCollapsedHeadingFroms(state: EditorState): number[] {
	// 見出しの折りたたみの範囲
	const RANGES = CollectHeadingFoldRanges(state);
	return RANGES.filter((range) => IsFoldedRange(state, range)).map((range) => range.headingFrom);
}

/**
 * 現在折りたたまれている見出しを、レベルと文言のキーで返す
 * 文書位置と違い、見出しより前の本文が変わっても同じ見出しを指す
 * @param state - 折りたたみ状態を持つ文書
 * @returns 折りたたみ中の見出しのキー。文書順。無いときは空配列
 */
export function GetCollapsedHeadingKeys(state: EditorState): CollapsedHeadingKey[] {
	// 見出しの折りたたみの範囲。文言と番号を持つ
	const RANGES = CollectHeadingFoldRanges(state);
	return RANGES.filter((range) => IsFoldedRange(state, range)).map((range) => ToCollapsedHeadingKey(range));
}

/**
 * 保存した見出しのキーを、いまの文書での見出しの先頭位置へ置き換える
 * レベル、文言、番号の 3 つが一致する見出しだけを返す。一致しないキーは捨て、近い別の見出しを代わりに畳まない
 * @param state - 位置を探す文書
 * @param keys - 保存した見出しのキー。空なら構文木を読まずに空配列を返す
 * @returns 一致した見出しの先頭オフセット。keys の順。一致が無ければ空配列
 */
export function ResolveCollapsedHeadingFroms(state: EditorState, keys: readonly CollapsedHeadingKey[]): number[] {
	// 探すキーが無ければ、文書全体の構文解析を省く
	if (keys.length === 0) return [];
	// 照合用の文字列から、見出しの先頭位置への表。番号を含むため、同じ文字列の見出しは文書に 1 つしか無い
	const FROM_BY_KEY = new Map(CollectHeadingFoldRanges(state).map((range): [string, number] => [HeadingMatchKey(range), range.headingFrom]));
	return keys.flatMap((key) => {
		// このキーに一致した見出しの先頭位置。いまの文書に無ければ undefined
		const FROM = FROM_BY_KEY.get(HeadingMatchKey(key));
		return FROM === undefined ? [] : [FROM];
	});
}

// ==============================================
// 展開と折りたたみ
// ==============================================

/**
 * 保存済み見出し位置を検証し、初期折りたたみ状態へ変換する
 * 選択が隠れている範囲は折りたたまない。整数でない位置と負の位置は無視する
 * @param state - 復元先の文書
 * @param headingFroms - 折りたたむ見出しの先頭オフセット。空なら状態を変えない
 * @returns 折りたたみを適用した状態。適用するものが無ければ state と同じ
 */
export function RestoreCollapsedHeadings(state: EditorState, headingFroms: readonly number[]): EditorState {
	// 保存位置に一致し、選択を隠さない折りたたみ Effect。一致が無ければ空
	const EFFECTS = CollapseEffectsForHeadingFroms(state, headingFroms);
	return EFFECTS.length > 0 ? state.update({ effects: EFFECTS }).state : state;
}

/**
 * 保存した見出しのキーに一致する見出しを、初期折りたたみ状態へ戻す
 * 一致の規則は ResolveCollapsedHeadingFroms、選択を隠す見出しを畳まない規則は RestoreCollapsedHeadings と同じ
 * @param state - 復元先の文書
 * @param keys - 折りたたむ見出しのキー。空なら状態を変えない
 * @returns 折りたたみを適用した状態。一致するものが無ければ state と同じ
 */
export function RestoreCollapsedHeadingKeys(state: EditorState, keys: readonly CollapsedHeadingKey[]): EditorState {
	return RestoreCollapsedHeadings(state, ResolveCollapsedHeadingFroms(state, keys));
}

/**
 * 表示中のエディタで、見出しのキーに一致する見出しを折りたたむ
 * 外部変更の再読込で全文を置き換えたあと、置き換える前の折りたたみを戻すのに使う
 * @param view - 折りたたみを dispatch するエディタ
 * @param keys - 折りたたむ見出しのキー。空なら何もしない
 * @returns 1 件以上折りたたんだとき true。一致が無い、またはすべて選択を隠すときは false
 */
export function CollapseHeadingsByKeys(view: EditorView, keys: readonly CollapsedHeadingKey[]): boolean {
	// 一致した見出しのうち、選択を隠さず、まだ畳んでいないものの折りたたみ Effect。無ければ空
	const EFFECTS = CollapseEffectsForHeadingFroms(view.state, ResolveCollapsedHeadingFroms(view.state, keys));
	// 折りたたむものが無ければ dispatch しない
	if (EFFECTS.length === 0) return false;
	// 置き換える前の折りたたみを戻す。選択は動かさない
	view.dispatch({
		// 一致した見出しの本文を折りたたむ Effect
		effects: EFFECTS,
		// 保存や再読込からの復元。ガター操作と区別する
		userEvent: 'fold.heading.restore'
	});
	return true;
}

/**
 * 検索やアウトラインの移動先を隠している親見出しを展開する
 * @param state - 選択と折りたたみを持つ文書
 * @returns 選択を隠す折りたたみを展開した状態。隠していなければ state と同じ
 */
export function RevealSelectionInCollapsedHeadings(state: EditorState): EditorState {
	// 選択を隠している折りたたみを開く効果
	const EFFECTS = UnfoldEffectsContainingSelection(state);
	return EFFECTS.length > 0 ? state.update({ effects: EFFECTS }).state : state;
}

/**
 * アウトラインで指定した見出し自身と、それを隠している親見出しを展開した状態を返す
 * @param state - 折りたたみを持つ文書
 * @param headingFrom - 展開する見出しの先頭オフセット。この位置を含む親も展開する
 * @returns 展開を適用した状態。対象が折りたたまれていなければ state と同じ
 */
export function RevealHeadingInCollapsedHeadings(state: EditorState, headingFrom: number): EditorState {
	// その見出しの折りたたみを開く効果
	const EFFECTS = UnfoldEffectsForHeading(state, headingFrom);
	return EFFECTS.length > 0 ? state.update({ effects: EFFECTS }).state : state;
}

/**
 * アウトラインで指定した見出し自身と、それを隠している親見出しを展開する
 * @param view - 展開を dispatch するエディタ
 * @param headingFrom - 展開する見出しの先頭オフセット
 * @returns 1 件以上展開したとき true。対象が無ければ false
 */
export function ExpandHeadingAt(view: EditorView, headingFrom: number): boolean {
	// 指定見出しと、それを隠している親の展開 Effect。折りたたみ中でなければ空
	const EFFECTS = UnfoldEffectsForHeading(view.state, headingFrom);
	// 展開するものが無ければ dispatch しない
	if (EFFECTS.length === 0) return false;
	// アウトラインからの展開。選択は動かさない
	view.dispatch({
		// 展開する範囲の Effect
		effects: EFFECTS,
		// アウトライン操作。他の折りたたみ更新と区別する
		userEvent: 'unfold.heading.outline'
	});
	return true;
}

/**
 * 文書内の、まだ折りたたまれていない見出しをすべて折りたたむ
 * 選択が本文の中にある見出しへキャレットを移し、選択が隠れないようにする
 * @param view - 折りたたみを dispatch するエディタ
 * @returns 1 件以上折りたたんだとき true。対象が無ければ false
 */
export function CollapseAllHeadings(view: EditorView): boolean {
	// まだ折りたたまれていない見出し。本文が空の見出しは collect に含まれない
	const RANGES = CollectHeadingFoldRanges(view.state).filter((range) => !IsFoldedRange(view.state, range));
	// 折りたたむものが無ければ dispatch しない
	if (RANGES.length === 0) return false;

	// 主選択の head（文字）。本文の中にある見出しへキャレットを移す判定に使う
	const SELECTION_HEAD = view.state.selection.main.head;
	// 選択を本文に含む見出し。無ければ undefined で、選択は動かさない
	const CONTAINING     = RANGES.find((range) => range.from < SELECTION_HEAD && SELECTION_HEAD <= range.to);
	// 未折りの見出しをすべて畳む。選択が本文の中なら、その見出しの先頭へキャレットを移す
	view.dispatch({
		// 折りたたむ範囲の Effect。本文が空の見出しは ranges に含まれない
		effects: RANGES.map((range) =>
			foldEffect.of(
				// この見出しの本文を折りたたむ範囲。見出し行自体は含めない
				{
					// 本文の開始（文字、含む）。見出しノードの直後
					from: range.from,
					// 本文の終端（文字、含まない）。次の同レベル以上の見出しの手前
					to: range.to
				}
			)
		),
		// 選択が本文の中にあるときだけ、その見出しの先頭へ移す。無ければ undefined で選択は動かさない
		selection: CONTAINING ? EditorSelection.cursor(CONTAINING.headingFrom, 1) : undefined,
		// 全文折りたたみ。個別のガター操作と区別する
		userEvent: 'fold.heading.all'
	});
	return true;
}

/**
 * 文書内の折りたたみ中の見出しをすべて展開する
 * @param view - 展開を dispatch するエディタ
 * @returns 1 件以上展開したとき true。折りたたみが無ければ false
 */
export function ExpandAllHeadings(view: EditorView): boolean {
	// 折りたたみを開く効果
	const EFFECTS: StateEffect<unknown>[] = [];
	for (const RANGE of CollectHeadingFoldRanges(view.state)) {
		// 折りたたみ中の見出しだけ展開する。展開済みは Effect に入れない
		if (IsFoldedRange(view.state, RANGE)) {
			EFFECTS.push(
				unfoldEffect.of(
					// 展開する本文の範囲。見出し行自体は折りたたみに含まれていない
					{
						// 本文の開始（文字、含む）
						from: RANGE.from,
						// 本文の終端（文字、含まない）
						to: RANGE.to
					}
				)
			);
		}
	}
	// 展開するものが無ければ dispatch しない
	if (EFFECTS.length === 0) return false;
	// 折りたたみ中の見出しをすべて開く。選択は動かさない
	view.dispatch({
		// 展開する範囲の Effect
		effects: EFFECTS,
		// 全文展開。個別のガター操作と区別する
		userEvent: 'fold.heading.all'
	});
	return true;
}

/**
 * 折りたたみ可能な見出しがあるかを返す
 * @param state - 範囲を数える文書
 * @returns 本文を持つ見出しが 1 つでもあるとき true
 */
export function HasFoldableHeadings(state: EditorState): boolean {
	return CollectHeadingFoldRanges(state).length > 0;
}

/**
 * 折りたたみ中の見出しがあるかを返す
 * @param state - 折りたたみ状態を持つ文書
 * @returns 1 件でも折りたたまれているとき true
 */
export function HasCollapsedHeadings(state: EditorState): boolean {
	return GetCollapsedHeadingFroms(state).length > 0;
}

// ==============================================
// 見出しガター
// ==============================================

/**
 * 見出し専用ガターと折りたたみ状態をエディタへ追加する Extension を返す
 * @param options - 折りたたみ変化の通知先。未指定時は空オブジェクトで、通知しない
 * @param options.onFoldChange - 折りたたみ状態が変わったときに呼ぶ。未指定時は呼ばない
 * @returns 折りたたみ、マーカー、ガター、変化通知、ガター用テーマ
 */
export function CreateHeadingFoldExtensions(options: HeadingFoldExtensionOptions = {}): Extension[] {
	// 表示範囲の見出しに折りたたみの印を描くプラグイン
	const MARKERS = ViewPlugin.fromClass(
		/** 表示範囲の見出しマーカーを保持する。文書、表示範囲、構文木、折りたたみ状態が変わったときだけ作り直す */ class {
			/** 表示範囲の見出しマーカー。該当が無いときは空集合 */
			public markers = RangeSet.empty as RangeSet<GutterMarker>;

			/**
			 * 開いた直後の表示範囲から見出しマーカーを作る
			 * @param view - 初期マーカーを作るエディタ
			 */
			constructor(view: EditorView) {
				this.markers = BuildHeadingFoldMarkers(view);
			}

			/**
			 * 文書、表示範囲、構文木、折りたたみ状態の変化をガターへ反映する
			 * それらが変わっていなければマーカーは維持する
			 * @param update - 今回のビュー更新
			 */
			update(update: ViewUpdate): void {
				// 文書、表示範囲、構文木、折りたたみ状態のどれかが変わったときだけマーカーを作り直す。四つとも同じ更新では維持する
				if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state) || update.startState.field(foldState, false) !== update.state.field(foldState, false)) {
					this.markers = BuildHeadingFoldMarkers(update.view);
				}
			}
		}
	);

	return [
		codeFolding({ placeholderText: '…' }),
		MARKERS,
		gutter({
			class: 'cm-headingFoldGutter',
			/**
			 * 表示範囲内の見出しマーカーを返す
			 * @param view - マーカーを持つエディタ。プラグインが無いときは空集合
			 * @returns 現在の見出しマーカー
			 */
			markers(view) {
				return view.plugin(MARKERS)?.markers ?? RangeSet.empty;
			},
			/**
			 * ガター幅を確保する初期マーカーを返す
			 * 折りたたみ前の幅計算用なので、展開状態のマーカーにする
			 * @returns 展開表示のマーカー
			 */
			initialSpacer() {
				return new HeadingFoldMarker(false);
			},
			domEventHandlers: {
				/**
				 * クリックした見出しの折りたたみ状態を切り替える
				 * 折りたたみで選択が隠れるときは、見出しの先頭へキャレットを移す
				 * @param view - 切り替えるエディタ
				 * @param line - クリックされたガター行。見出し行と一致するときだけ処理する
				 * @param event - クリック。見出し行なら既定の動作を止める
				 * @returns 見出しを切り替えたとき true。見出し行でなければ false
				 */
				click(view, line, event) {
					// クリックした行の見出しの折りたたみの範囲。見出しでなければ undefined
					const RANGE = CollectHeadingFoldRanges(view.state).find((entry) => view.state.doc.lineAt(entry.headingFrom).from === line.from);
					// クリック行が見出しでなければ、ガターの既定動作に任せる
					if (!RANGE) return false;
					event.preventDefault();
					// 折りたたみ中なら展開する。展開中はこの分岐に入らず、折りたたみへ進む
					if (IsFoldedRange(view.state, RANGE)) {
						// 折りたたみ中の見出しを開く。選択は動かさない
						view.dispatch({
							// この見出しの本文を展開する
							effects: unfoldEffect.of(
								// 展開する本文の範囲。見出し行自体は折りたたみに含まれていない
								{
									// 本文の開始（文字、含む）
									from: RANGE.from,
									// 本文の終端（文字、含まない）
									to: RANGE.to
								}
							),
							// ガターのクリック。全文折りたたみと区別する
							userEvent: 'fold.heading'
						});
						return true;
					}

					// 主選択の head（文字）。本文の中なら、折りたたむ前に見出し先頭へ移す
					const SELECTION_HEAD = view.state.selection.main.head;
					// 展開中の見出しを畳む。選択が本文の中なら見出し先頭へ移す
					view.dispatch({
						// この見出しの本文を折りたたむ
						effects: foldEffect.of(
							// 折りたたむ本文の範囲。見出し行自体は含めない
							{
								// 本文の開始（文字、含む）
								from: RANGE.from,
								// 本文の終端（文字、含まない）
								to: RANGE.to
							}
						),
						// 選択が本文の中にあるときだけ見出し先頭へ移す。外れていれば undefined で選択は動かさない
						selection: RANGE.from < SELECTION_HEAD && SELECTION_HEAD <= RANGE.to ? EditorSelection.cursor(RANGE.headingFrom, 1) : undefined,
						// ガターのクリック。全文折りたたみと区別する
						userEvent: 'fold.heading'
					});
					return true;
				}
			}
		}),
		EditorView.updateListener.of((update) => {
			// 選択が変わったとき、選択を隠している見出しを展開する。選択が動いていない更新では見ない
			if (update.selectionSet) {
				// 選択の anchor または head を隠している展開 Effect。隠していなければ空
				const EFFECTS = UnfoldEffectsContainingSelection(update.state);
				// 隠している範囲があるときだけ展開を送る。無ければ折りたたみ通知の判定へ進む
				if (EFFECTS.length > 0) {
					// 選択を隠している見出しを開く。選択位置は維持する
					update.view.dispatch({
						// 選択の anchor または head を隠している範囲の展開 Effect
						effects: EFFECTS,
						// 選択移動に伴う展開。ガター操作と区別する
						userEvent: 'unfold.heading.reveal'
					});
					return;
				}
			}
			// 折りたたみ状態が変わったときだけ通知する。選択だけの更新では呼ばない
			if (update.startState.field(foldState, false) !== update.state.field(foldState, false)) {
				options.onFoldChange?.(update.view);
			}
		}),
		EditorView.baseTheme({
			'.cm-headingFoldGutter': {
				width: '16px'
			},
			'.cm-headingFoldGutter .cm-gutterElement': {
				padding: '0',
				cursor: 'pointer'
			},
			'.cm-headingFoldMarker': {
				display: 'inline-flex',
				width: '16px',
				height: '100%',
				alignItems: 'center',
				justifyContent: 'center',
				color: 'var(--tms-mde-color-text-muted)',
				fontSize: '11px',
				userSelect: 'none'
			},
			'.cm-foldPlaceholder': {
				border: '0',
				backgroundColor: 'transparent',
				color: 'var(--tms-mde-color-text-muted)'
			}
		})
	];
}

/**
 * 見出しガターに表示する展開状態マーカー
 * 同じ collapsed のインスタンスは eq で再利用できる
 */
class HeadingFoldMarker extends GutterMarker {
	/**
	 * 展開か折りたたみかを保持する
	 * @param COLLAPSED - true のとき折りたたみ表示。false のとき展開表示
	 */
	constructor(readonly COLLAPSED: boolean) {
		super();
	}

	/**
	 * 同一表示状態ならマーカーを再利用できるかを返す
	 * @param other - 比較するガターマーカー。HeadingFoldMarker 以外は再利用しない
	 * @returns collapsed が同じ HeadingFoldMarker のとき true
	 */
	eq(other: GutterMarker): boolean {
		return other instanceof HeadingFoldMarker && other.COLLAPSED === this.COLLAPSED;
	}

	/**
	 * ガター用の DOM を生成する
	 * 折りたたみ中は ▶、展開中は ▼。読み上げ対象にはしない
	 * @returns 見出しマーカーの span
	 */
	toDOM(): Node {
		// ガターへ出す span。折りたたみ中かで中身を変える
		const MARKER       = document.createElement('span');
		// テーマが幅と色を当てるクラス。折りたたみ状態では変えない
		MARKER.className   = 'cm-headingFoldMarker';
		// 折りたたみ中は ▶、展開中は ▼
		MARKER.textContent = this.COLLAPSED ? '▶' : '▼';
		// ホバーで示す操作。折りたたみ中は展開、展開中は折りたたみ
		MARKER.title       = this.COLLAPSED ? '見出しを展開' : '見出しを折りたたむ';
		// 読み上げ対象にしない。操作の説明は title が持つ
		MARKER.setAttribute('aria-hidden', 'true');
		return MARKER;
	}
}

/**
 * 現在の表示範囲にある見出しマーカーを構築する
 * @param view - 表示範囲と折りたたみ状態を持つエディタ
 * @returns 表示範囲内の見出し行だけのマーカー。範囲外は含めない
 */
function BuildHeadingFoldMarkers(view: EditorView): RangeSet<GutterMarker> {
	// 印の集まりを作るもの
	const BUILDER = new RangeSetBuilder<GutterMarker>();
	for (const RANGE of CollectHeadingFoldRanges(view.state)) {
		// 見出しの行
		const LINE = view.state.doc.lineAt(RANGE.headingFrom);
		// 行が表示範囲より上で終わる、または表示範囲より下で始まるときはマーカーを作らない。どちらか一方でも範囲外
		if (LINE.to < view.viewport.from || LINE.from > view.viewport.to) continue;
		BUILDER.add(LINE.from, LINE.from, new HeadingFoldMarker(IsFoldedRange(view.state, RANGE)));
	}
	return BUILDER.finish();
}

/**
 * 指定した見出し範囲が現在折りたたまれているかを判定する
 * from と to が両方一致する折りたたみだけを、その見出しとみなす
 * @param state - 折りたたみ範囲を持つ文書
 * @param range - 判定する見出し範囲
 * @returns 同じ from と to の折りたたみがあるとき true
 */
function IsFoldedRange(state: EditorState, range: HeadingFoldRange): boolean {
	// 同じ from と to の折りたたみが見つかったか。無ければ false のまま
	let found = false;
	foldedRanges(state).between(range.from, range.from, (from, to) => {
		// 開始と終了が両方一致する折りたたみだけ、その見出しとみなす。どちらか一方が違う範囲は別の折りたたみ
		if (from === range.from && to === range.to) found = true;
	});
	return found;
}

/**
 * 見出しの先頭位置から、まだ畳んでいない見出しの折りたたみ Effect を作る
 * 選択の head を隠す見出しは除く。整数でない位置と負の位置は無視する
 * @param state - 折りたたむ文書
 * @param headingFroms - 折りたたむ見出しの先頭オフセット。一致しない位置は捨てる
 * @returns 文書順の折りたたみ Effect。畳むものが無ければ空配列
 */
function CollapseEffectsForHeadingFroms(state: EditorState, headingFroms: readonly number[]): StateEffect<unknown>[] {
	// 折りたたむ見出し先頭。整数でない値と負の値は捨てる。残らなければ空集合
	const REQUESTED = new Set(headingFroms.filter((value) => Number.isInteger(value) && value >= 0));
	// 有効な位置が 1 つも無ければ、構文木を読まずに終える
	if (REQUESTED.size === 0) return [];

	// 主選択の head（文字）。この位置を隠す範囲は折りたたまない
	const SELECTION_HEAD = state.selection.main.head;
	return CollectHeadingFoldRanges(state)
		.filter((range) => REQUESTED.has(range.headingFrom))
		.filter((range) => !(range.from < SELECTION_HEAD && SELECTION_HEAD <= range.to))
		.filter((range) => !IsFoldedRange(state, range))
		.map((range) =>
			foldEffect.of(
				// この見出しの本文を折りたたむ範囲。見出し行自体は含めない
				{
					// 本文の開始（文字、含む）。見出しノードの直後
					from: range.from,
					// 本文の終端（文字、含まない）。次の同レベル以上の見出しの手前
					to: range.to
				}
			)
		);
}

/**
 * 現在の選択を隠している折りたたみ見出しの展開 Effect を返す
 * @param state - 選択と折りたたみを持つ文書
 * @returns 選択の anchor または head を隠している範囲の展開 Effect。無ければ空配列
 */
function UnfoldEffectsContainingSelection(state: EditorState): StateEffect<unknown>[] {
	return CollectHeadingFoldRanges(state)
		.filter((range) => IsFoldedRange(state, range))
		.filter((range) => state.selection.ranges.some((selection) => (range.from < selection.anchor && selection.anchor <= range.to) || (range.from < selection.head && selection.head <= range.to)))
		.map((range) =>
			unfoldEffect.of(
				// 選択を隠している本文を展開する範囲
				{
					// 本文の開始（文字、含む）
					from: range.from,
					// 本文の終端（文字、含まない）
					to: range.to
				}
			)
		);
}

/**
 * 指定見出し自身と、その位置を隠している親見出しの展開 Effect を返す
 * @param state - 折りたたみを持つ文書
 * @param headingFrom - 展開する見出しの先頭オフセット。この位置を本文に含む親も含める
 * @returns 折りたたみ中のものだけの展開 Effect。無ければ空配列
 */
function UnfoldEffectsForHeading(state: EditorState, headingFrom: number): StateEffect<unknown>[] {
	return CollectHeadingFoldRanges(state)
		.filter((range) => IsFoldedRange(state, range))
		.filter((range) => range.headingFrom === headingFrom || (range.from < headingFrom && headingFrom <= range.to))
		.map((range) =>
			unfoldEffect.of(
				// 指定見出し、またはそれを隠している親の本文を展開する範囲
				{
					// 本文の開始（文字、含む）
					from: range.from,
					// 本文の終端（文字、含まない）
					to: range.to
				}
			)
		);
}

// ==============================================
// 見出しの文言とキー
// ==============================================

/**
 * 見出しの文言の空白を揃える。連続する空白と改行を 1 つの空白にし、前後を除く
 * 構文木から取り出した文言と、保存から読んだ文言の両方に通し、照合の表記を揃える
 * @param text - 揃える文言。空文字なら空文字を返す
 * @returns 空白を揃えた文言
 */
export function NormalizeHeadingText(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/**
 * 見出しノードから、# や Setext の下線を除いた文言を取り出す
 * 複数行の Setext 見出しは、行を空白でつないで 1 行にする
 * @param state - 見出しを含む文書
 * @param node - ATXHeading または SetextHeading のノード。記号は HeaderMark の子ノードで見分ける
 * @returns 空白を揃えた文言。記号だけの見出しは空文字
 */
function HeadingText(state: EditorState, node: SyntaxNode): string {
	// 記号を除いた文言の断片。記号の前後で区切る
	const PARTS: string[] = [];
	// 次に切り出す位置（文字）。見出しの先頭から始め、記号を越えるたびに進める
	let position          = node.from;
	for (const MARK of node.getChildren('HeaderMark')) {
		PARTS.push(state.sliceDoc(position, MARK.from));
		// 記号の直後。次の断片はここから切り出す
		position = MARK.to;
	}
	PARTS.push(state.sliceDoc(position, node.to));
	return NormalizeHeadingText(PARTS.join(' '));
}

/**
 * 同じレベルと文言の見出しを数える表のキーを作る
 * 文言は空白を揃えてあり改行を含まないため、改行を区切りにする
 * @param level - 見出しレベル。1 から 6
 * @param text - 空白を揃えた文言
 * @returns レベルと文言をつないだ文字列
 */
function HeadingCountKey(level: number, text: string): string {
	return `${level}\n${text}`;
}

/**
 * 保存したキーと、いまの文書の見出しを照合する文字列を作る
 * レベル、番号、文言の 3 つが同じときだけ同じ文字列になる
 * @param key - 照合する見出し。HeadingFoldRange もこの形を満たす
 * @returns レベル、番号、文言を改行でつないだ文字列
 */
function HeadingMatchKey(key: CollapsedHeadingKey): string {
	return `${key.level}\n${key.occurrence}\n${key.text}`;
}

/**
 * 折りたたみ範囲から、保存に使う見出しのキーだけを取り出す
 * @param range - 折りたたみ中の見出しの範囲
 * @returns 文書位置を含まないキー
 */
function ToCollapsedHeadingKey(range: HeadingFoldRange): CollapsedHeadingKey {
	return {
		// 見出しレベル。1 から 6
		level: range.level,
		// 記号を除いた文言
		text: range.text,
		// 同じレベルと文言の中での番号。0 から
		occurrence: range.occurrence
	};
}
