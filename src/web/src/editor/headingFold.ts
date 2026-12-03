/**
 * 見出し単位の折りたたみ範囲と、見出しガターのマーカーを持つ
 * 折りたたみ状態の保存先は呼び出し側が持ち、本ファイルは構文木から範囲を作り、渡された位置を折りたたみへ戻す
 * @file
 */
import { codeFolding, ensureSyntaxTree, foldEffect, foldedRanges, foldState, syntaxTree, unfoldEffect } from '@codemirror/language';
import { EditorSelection, RangeSet, RangeSetBuilder, type EditorState, type Extension, type StateEffect } from '@codemirror/state';
import { EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from '@codemirror/view';

/** ATX または Setext の見出しノード名。キャプチャは見出しレベル 1 から 6 */
const HEADING_NODE_PATTERN  = /^(?:ATXHeading|SetextHeading)([1-6])$/;
/** 文書全体の構文木を待つ上限（ms）。超えたら、その時点の構文木で範囲を作る */
const FULL_PARSE_TIMEOUT_MS = 200;

/**
 * 見出し本文の折りたたみ範囲
 * 見出し行自身は含めず、次の同レベル以上の見出しの手前までを畳む
 */
export type HeadingFoldRange = {
	/** 見出しノード先頭の文書オフセット。折りたたみ状態のキーに使う */
	headingFrom: number;
	/** 見出しレベル。1 から 6 */
	level: number;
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
 * 本文が空の見出しは範囲に含めない
 * @param state - 構文木を持つ文書。折りたたみ後でも文書全体を解析してから範囲を決める
 * @returns 文書順の折りたたみ範囲。見出しが無いときは空配列
 */
export function CollectHeadingFoldRanges(state: EditorState): HeadingFoldRange[] {
	// 文書順の見出し。本文が空でも一旦集め、範囲を作る段で落とす
	const HEADINGS: Array<{ headingFrom: number; headingTo: number; level: number }> = [];
	// 折りたたみ後は表示範囲外の構文解析が省略されるため、保存・復元でも文書全体を明示的に解析する
	const TREE                                                                       = ensureSyntaxTree(state, state.doc.length, FULL_PARSE_TIMEOUT_MS) ?? syntaxTree(state);
	// 構文木の走査位置。見出し名のノードだけを集める
	const CURSOR                                                                     = TREE.cursor();
	do {
		// 見出しノード名に一致したレベル。ATX でも Setext でも、名前が違えば null
		const MATCH = HEADING_NODE_PATTERN.exec(CURSOR.name);
		// 見出しでないノードは範囲の材料にしない
		if (!MATCH) continue;
		// 見出しの位置とレベル。本文の終わりは後段で決める
		HEADINGS.push({
			// 見出しノード先頭（文書オフセット）。折りたたみ状態のキー
			headingFrom: CURSOR.from,
			// 見出しノード末尾（文書オフセット、含まない）
			headingTo: CURSOR.to,
			// 見出しレベル。1 から 6。キャプチャの数字
			level: Number(MATCH[1])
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
		return FROM < TO ? [{ headingFrom: heading.headingFrom, level: heading.level, from: FROM, to: TO }] : [];
	});
}

/**
 * 現在折りたたまれている見出しの文書位置を返す
 * @param state - 折りたたみ状態を持つ文書
 * @returns 折りたたみ中の見出し先頭オフセット。無いときは空配列
 */
export function GetCollapsedHeadingFroms(state: EditorState): number[] {
	// 見出しの折りたたみの範囲
	const RANGES = CollectHeadingFoldRanges(state);
	return RANGES.filter((range) => IsFoldedRange(state, range)).map((range) => range.headingFrom);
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
	// 折りたたむ見出し先頭。整数でない値と負の値は捨てる。残らなければ空集合
	const REQUESTED = new Set(headingFroms.filter((value) => Number.isInteger(value) && value >= 0));
	// 有効な位置が 1 つも無ければ、状態を変えない
	if (REQUESTED.size === 0) return state;

	// 主選択の head（文字）。この位置を隠す範囲は折りたたまない
	const SELECTION_HEAD = state.selection.main.head;
	// 保存位置に一致し、選択を隠さない折りたたみ Effect。一致が無ければ空
	const EFFECTS        = CollectHeadingFoldRanges(state)
		.filter((range) => REQUESTED.has(range.headingFrom))
		.filter((range) => !(range.from < SELECTION_HEAD && SELECTION_HEAD <= range.to))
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
	return EFFECTS.length > 0 ? state.update({ effects: EFFECTS }).state : state;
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
