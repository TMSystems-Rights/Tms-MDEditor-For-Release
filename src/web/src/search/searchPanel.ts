/**
 * 検索パネルの開閉、一致の移動、置換、スクロール補正をエディタ状態へつなぐ
 * @file
 */

import { EditorSelection, Facet, StateEffect, StateField, type Extension, type Transaction } from '@codemirror/state';
import { SearchQuery, closeSearchPanel, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, searchPanelOpen, setSearchQuery } from '@codemirror/search';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type Panel, type ViewUpdate } from '@codemirror/view';
import { CountSearchMatches, FindSearchMatchFromPosition, FindSearchMatchFromRange, GetRegularExpressionError, type SearchMatchDirection, type SearchMatchRange } from './searchLogic';
import { CALLOUT_FOLD_FIELD, IsCalloutCollapsed, SET_CALLOUT_FOLD_EFFECT } from '../livePreview/calloutFold';
import { FindCalloutContainingRange } from '../livePreview/lineDecorations';
import type { SearchSettings } from '../types/app';

/**
 * 検索パネルのモード
 * `find` は検索だけ、`replace` は置換欄も出す
 */
type SearchPanelMode = 'find' | 'replace';

/**
 * 検索の移動がコールアウトの開閉を戻すかどうか
 */
type SearchBehaviorSettings = {
	/** 次の一致へ移ったあと、検索で開いたコールアウトを元の折りたたみへ戻すか */
	restoreCalloutFoldStateOnMove: boolean;
};

/** パネルを検索か置換のどちらで開くかを渡す effect */
const SET_SEARCH_PANEL_MODE_EFFECT     = StateEffect.define<SearchPanelMode>();
/** CodeMirror 標準の一致へのスクロールを置き換える印。位置合わせはこちらの補正が行う */
const NO_SEARCH_SCROLL_EFFECT          = StateEffect.define<void>();
/** 検索で開いたコールアウトの開始位置を更新する effect。null は自動展開が無い */
const SET_AUTO_EXPANDED_CALLOUT_EFFECT = StateEffect.define<number | null>({
	/**
	 * ドキュメント変更後も自動展開コールアウト位置を追従させる
	 * @param value - コールアウト開始位置
	 * @param changes - 変更情報
	 * @returns 変更後のコールアウト開始位置
	 */
	map: (value, changes) => (value === null ? null : changes.mapPos(value, 1))
});
/** いま強調する一致範囲を更新する effect。null は強調を消す */
const SET_CURRENT_SEARCH_MATCH_EFFECT  = StateEffect.define<SearchMatchRange | null>({
	/**
	 * ドキュメント変更後も検索一致範囲を可能な限り追従させる
	 * @param value - 現在一致範囲
	 * @param changes - 変更情報
	 * @returns 変更後の一致範囲
	 */
	map: (value, changes) =>
		value
			? {
				// 変更後の開始。一致が無いときはこのオブジェクト自体を作らない
				from: changes.mapPos(value.from),
				// 変更後の終了
				to: changes.mapPos(value.to)
			}
			: null
});

/** スクロール補正の requestMeasure を、他の計測と区別するキー */
const SEARCH_SCROLL_CORRECTION_KEY = {};
/** 一致をビューポート上端から何割の位置へ置くか */
const SEARCH_SCROLL_VIEWPORT_RATIO = 0.35;
/** 端に近すぎるときに再調整する余白（px） */
const SEARCH_SCROLL_MARGIN_PX      = 24;
/** DOM 計測で位置を合わせ直す回数 */
const SEARCH_SCROLL_FINE_ATTEMPTS  = 5;
/** 選択の反映を待ってからスクロールを始めるミリ秒 */
const SEARCH_SCROLL_DELAY_MS       = 35;

/** 設定が無いときの検索挙動。移動後にコールアウトは閉じ直さない */
const DEFAULT_SEARCH_BEHAVIOR_SETTINGS: SearchBehaviorSettings = {
	restoreCalloutFoldStateOnMove: false
};

/** エディタへ渡した検索設定を、パネルが読む形へ揃える */
const SEARCH_BEHAVIOR_SETTINGS_FACET = Facet.define<SearchSettings | undefined, SearchBehaviorSettings>({
	/**
	 * 検索挙動設定を統合する
	 * @param values - 設定値
	 * @returns 正規化後設定
	 */
	combine(values: readonly (SearchSettings | undefined)[]): SearchBehaviorSettings {
		// 最後に渡された設定。未設定だけなら undefined で既定の折り戻しを使う
		const LATEST = [...values].reverse().find((value) => value);
		return {
			restoreCalloutFoldStateOnMove: LATEST?.restoreCalloutFoldStateOnMove ?? DEFAULT_SEARCH_BEHAVIOR_SETTINGS.restoreCalloutFoldStateOnMove
		};
	}
});

/** いまの一致に付ける装飾。標準の検索ハイライトとは別に出す */
const CURRENT_SEARCH_MATCH_DECORATION = Decoration.mark({
	class: 'cm-searchMatch cm-searchMatch-selected tms-mde-search-current-match'
});

/**
 * 1 回の DOM 計測で分かった、スクロールの修正量
 */
type SearchScrollCorrectionMeasure = {
	/** 一致を目標位置へ動かすスクロール量（px）。正は下方向 */
	delta: number;
	/** 高さが変わったため、もう一度測るか */
	needsRetry: boolean;
};

/**
 * ビューポート上で測った、いまの一致の上下端
 */
type SearchScrollTargetRect = {
	/** ビューポート上端からの一致の上端（px） */
	top: number;
	/** ビューポート上端からの一致の下端（px） */
	bottom: number;
};

/** スクロール補正が追う一致範囲。null は補正をやめる */
type SearchScrollTarget = SearchMatchRange | null;

/** 新しい移動が始まったら true を返し、遅れた補正を捨てる */
type SearchScrollCancelCheck = () => boolean;

/** パネルが検索か置換かを保持する状態 */
const SEARCH_PANEL_MODE_FIELD = StateField.define<SearchPanelMode>({
	/**
	 * 検索モードの初期値を返す
	 * @returns 初期モード
	 */
	create: () => 'find',
	/**
	 * パネルモード変更を状態へ反映する
	 * @param value - 現在のモード
	 * @param transaction - トランザクション
	 * @returns 更新後のモード
	 */
	update: (value: SearchPanelMode, transaction: Transaction) => {
		for (const EFFECT of transaction.effects) {
			// パネルを検索か置換のどちらで開くか。この effect が無ければ今のモードを残す
			if (EFFECT.is(SET_SEARCH_PANEL_MODE_EFFECT)) {
				return EFFECT.value;
			}
		}

		return value;
	}
});

/** 検索移動で開いたコールアウトの開始位置。閉じ直すときに使う */
const AUTO_EXPANDED_CALLOUT_FIELD = StateField.define<number | null>({
	/**
	 * 検索移動で自動展開したコールアウト位置の初期値を返す
	 * @returns コールアウト開始位置
	 */
	create: () => null,
	/**
	 * 自動展開コールアウト位置の更新を状態へ反映する
	 * @param value - 現在位置
	 * @param transaction - トランザクション
	 * @returns 更新後位置
	 */
	update: (value: number | null, transaction: Transaction) => {
		// 文書変更後の開始位置。未展開の null は追従させず null のまま
		let nextValue = transaction.docChanged && value !== null ? transaction.changes.mapPos(value, 1) : value;

		for (const EFFECT of transaction.effects) {
			// 自動展開の指定。null は展開が無い。文書追従より後に来た指定が残る
			if (EFFECT.is(SET_AUTO_EXPANDED_CALLOUT_EFFECT)) {
				nextValue = EFFECT.value;
			}
		}

		return nextValue;
	}
});

/** いまの一致範囲。文書編集後も追従する */
const CURRENT_SEARCH_MATCH_FIELD = StateField.define<SearchMatchRange | null>({
	/**
	 * 現在の検索一致範囲の初期値を返す
	 * @returns 初期一致範囲
	 */
	create: () => null,
	/**
	 * 検索一致範囲の更新を状態へ反映する
	 * @param value - 現在一致範囲
	 * @param transaction - トランザクション
	 * @returns 更新後の一致範囲
	 */
	update: (value: SearchMatchRange | null, transaction: Transaction) => {
		// 文書変更後の範囲。一致が無い、または文書が変わっていなければ今の値
		let nextValue =
			transaction.docChanged && value
				? {
					// 変更後の開始
					from: transaction.changes.mapPos(value.from),
					// 変更後の終了
					to: transaction.changes.mapPos(value.to)
				}
				: value;

		for (const EFFECT of transaction.effects) {
			// 検索文字列が変わった。古い一致は捨てる
			if (EFFECT.is(setSearchQuery)) {
				nextValue = null;
			}

			// 明示の現在一致。同じトランザクションでクエリも変わったときはこちらが後に残る
			if (EFFECT.is(SET_CURRENT_SEARCH_MATCH_EFFECT)) {
				nextValue = EFFECT.value;
			}
		}

		return nextValue;
	},
	/**
	 * 現在一致範囲をライブプレビューと干渉しにくい独自マーカーで描画する
	 * @param field - 状態フィールド
	 * @returns デコレーション拡張
	 */
	provide: (field) => EditorView.decorations.from(field, (match): DecorationSet => (match && match.from < match.to ? Decoration.set([CURRENT_SEARCH_MATCH_DECORATION.range(match.from, match.to)]) : Decoration.none))
});

/**
 * 検索パネルを検索モードで開く
 * @param view - エディタビュー
 * @returns コマンド処理結果
 */
export function OpenFindPanel(view: EditorView): boolean {
	// パネルを開く前に検索モードへする。開く処理がモードを読む
	view.dispatch({ effects: SET_SEARCH_PANEL_MODE_EFFECT.of('find') });
	// パネルを開けたか。false でもモードは検索のままにする
	const HANDLED = openSearchPanel(view);
	// 開いた後も検索モードを維持する。開く処理がモードを変えても戻す
	view.dispatch({ effects: SET_SEARCH_PANEL_MODE_EFFECT.of('find') });
	return HANDLED;
}

/**
 * 検索パネルを置換モードで開く
 * @param view - エディタビュー
 * @returns コマンド処理結果
 */
export function OpenReplacePanel(view: EditorView): boolean {
	// パネルを開く前に置換モードへする。開く処理がモードを読む
	view.dispatch({ effects: SET_SEARCH_PANEL_MODE_EFFECT.of('replace') });
	// パネルを開けたか。false でもモードは置換のままにする
	const HANDLED = openSearchPanel(view);
	// 開いた後も置換モードを維持する
	view.dispatch({ effects: SET_SEARCH_PANEL_MODE_EFFECT.of('replace') });
	return HANDLED;
}

/**
 * 検索パネルが開いている場合に閉じる
 * @param view - エディタビュー
 * @returns 閉じた場合 true
 */
export function CloseOpenSearchPanel(view: EditorView): boolean {
	// パネルが閉じていれば、一致解除も閉じる処理もしない
	if (!searchPanelOpen(view.state)) {
		return false;
	}

	ClearCurrentSearchMatch(view);
	return closeSearchPanel(view);
}

/**
 * 現在の検索条件で次 / 前の一致へ移動する
 * @param view - エディタビュー
 * @param direction - 検索方向
 * @returns 移動した場合 true
 */
export function MoveToSearchMatch(view: EditorView, direction: SearchMatchDirection): boolean {
	// いまの検索条件。無効なら移動先は無い
	const QUERY = getSearchQuery(view.state);
	// 現在の一致から見た隣。一致が無ければ null
	const MATCH = FindSearchMatchFromRange(view.state, QUERY, view.state.field(CURRENT_SEARCH_MATCH_FIELD), direction);
	// 隣が無い。ハイライトを外して移動しない
	if (!MATCH) {
		ClearCurrentSearchMatch(view);
		return false;
	}

	SetCurrentSearchMatch(view, MATCH);
	return true;
}

/**
 * 検索条件更新と現在一致への移動を同一トランザクションで反映する
 * @param view - エディタビュー
 * @param query - 検索条件
 * @param position - 検索基準位置
 * @param direction - 検索方向
 * @returns 移動先がある場合 true
 */
function SetSearchQueryAndMoveFromPosition(view: EditorView, query: SearchQuery, position: number, direction: SearchMatchDirection): boolean {
	// 基準位置から見た移動先。無ければ null
	const MATCH = FindSearchMatchFromPosition(view.state, query, position, direction);
	// 移動先が無い。条件だけ更新し、一致表示は外す
	if (!MATCH) {
		// 条件の更新と一致解除を同じトランザクションにする
		view.dispatch({
			// 新しい条件と、一致を消す印
			effects: [setSearchQuery.of(query), ...GetClearSearchEffects(view)]
		});
		return false;
	}

	// 条件更新と一致への移動を同じトランザクションにする
	view.dispatch({
		// 新しい条件と、一致を出す印
		effects: [setSearchQuery.of(query), ...GetSearchMatchEffects(view, MATCH)],
		// 実選択は一致の先頭の空キャレット。範囲選択にはしない
		selection: EditorSelection.cursor(MATCH.from),
		// 検索移動であることを示す userEvent
		userEvent: 'select.search'
	});
	return true;
}

/**
 * 現在の検索一致範囲を反映し、実選択はカーソルだけへ畳む
 * @param view - エディタビュー
 * @param match - 検索一致範囲
 */
function SetCurrentSearchMatch(view: EditorView, match: SearchMatchRange): void {
	// 一致の表示と、実選択を先頭へ畳む更新
	view.dispatch({
		// コールアウト展開と現在一致の印
		effects: GetSearchMatchEffects(view, match),
		// 実選択は一致の先頭。範囲はハイライト側が持つ
		selection: EditorSelection.cursor(match.from),
		// 検索移動であることを示す userEvent
		userEvent: 'select.search'
	});
}

/**
 * 検索一致を表示するために必要な Effect を生成する
 * @param view - エディタビュー
 * @param match - 検索一致範囲
 * @returns 検索一致反映 Effect
 */
function GetSearchMatchEffects(view: EditorView, match: SearchMatchRange): StateEffect<unknown>[] {
	// この移動で足す印。空のまま返すことはない
	const EFFECTS: StateEffect<unknown>[]   = [];
	// 検索の折りたたみ挙動。移動のたびに折りを戻すかが入る
	const SETTINGS                          = view.state.facet(SEARCH_BEHAVIOR_SETTINGS_FACET);
	// 移動のたびに、検索で開いたコールアウトを閉じ直すか
	const SHOULD_RESTORE_CALLOUT_FOLD_STATE = SETTINGS.restoreCalloutFoldStateOnMove;
	// 検索で開いたコールアウトの開始位置。開いていなければ null
	const AUTO_EXPANDED_CALLOUT_FROM        = view.state.field(AUTO_EXPANDED_CALLOUT_FIELD, false) ?? null;
	// 一致を含むコールアウト。外なら null
	const TARGET_CALLOUT                    = FindCalloutContainingRange(view.state, match.from, match.to);
	// 一致先コールアウトの開始位置。外なら null
	const TARGET_CALLOUT_FROM               = TARGET_CALLOUT?.calloutFrom ?? null;

	// 戻す設定があり、開いたコールアウトと一致先が同じときだけその位置を維持する。どちらか一方では null
	let nextAutoExpandedCalloutFrom: number | null = SHOULD_RESTORE_CALLOUT_FOLD_STATE && AUTO_EXPANDED_CALLOUT_FROM === TARGET_CALLOUT_FROM ? AUTO_EXPANDED_CALLOUT_FROM : null;

	// 戻す設定があり、別のコールアウトを開いたまま。三つ揃わないときは閉じ直さない
	if (SHOULD_RESTORE_CALLOUT_FOLD_STATE && AUTO_EXPANDED_CALLOUT_FROM !== null && AUTO_EXPANDED_CALLOUT_FROM !== TARGET_CALLOUT_FROM) {
		// 前に開いたコールアウトを閉じる
		EFFECTS.push(
			SET_CALLOUT_FOLD_EFFECT.of({
				// 閉じるコールアウトの開始位置
				from: AUTO_EXPANDED_CALLOUT_FROM,
				// 折りたたむ
				collapsed: true
			})
		);
	}

	// 一致先のコールアウトがあり、かつ折りたたまれている。どちらか一方では開かない
	if (TARGET_CALLOUT && IsTargetCalloutCollapsed(view, TARGET_CALLOUT)) {
		// 一致が見えるよう、そのコールアウトを開く
		EFFECTS.push(
			SET_CALLOUT_FOLD_EFFECT.of({
				// 開くコールアウトの開始位置
				from: TARGET_CALLOUT.calloutFrom,
				// 展開する
				collapsed: false
			})
		);
		nextAutoExpandedCalloutFrom = SHOULD_RESTORE_CALLOUT_FOLD_STATE ? TARGET_CALLOUT.calloutFrom : null;
	}

	// 検索で開いた位置の記録が変わるときだけ更新する
	if (nextAutoExpandedCalloutFrom !== AUTO_EXPANDED_CALLOUT_FROM) {
		EFFECTS.push(SET_AUTO_EXPANDED_CALLOUT_EFFECT.of(nextAutoExpandedCalloutFrom));
	}

	EFFECTS.push(SET_CURRENT_SEARCH_MATCH_EFFECT.of(match));
	return EFFECTS;
}

/**
 * 検索一致解除時に必要な Effect を生成する
 * @param view - エディタビュー
 * @returns 検索一致解除 Effect
 */
function GetClearSearchEffects(view: EditorView): StateEffect<unknown>[] {
	// 一致を消すときに足す印
	const EFFECTS: StateEffect<unknown>[] = [];
	// 折りを戻す設定
	const SETTINGS                        = view.state.facet(SEARCH_BEHAVIOR_SETTINGS_FACET);
	// 検索で開いたコールアウトの開始位置。無ければ null
	const AUTO_EXPANDED_CALLOUT_FROM      = view.state.field(AUTO_EXPANDED_CALLOUT_FIELD, false) ?? null;

	// 戻す設定があり、開いたコールアウトがある。どちらか一方では閉じ直さない
	if (SETTINGS.restoreCalloutFoldStateOnMove && AUTO_EXPANDED_CALLOUT_FROM !== null) {
		// 検索で開いたコールアウトを閉じる
		EFFECTS.push(
			SET_CALLOUT_FOLD_EFFECT.of({
				// 閉じるコールアウトの開始位置
				from: AUTO_EXPANDED_CALLOUT_FROM,
				// 折りたたむ
				collapsed: true
			})
		);
	}

	// 開いた記録が残っている。設定に関係なく記録自体は消す
	if (AUTO_EXPANDED_CALLOUT_FROM !== null) {
		EFFECTS.push(SET_AUTO_EXPANDED_CALLOUT_EFFECT.of(null));
	}

	EFFECTS.push(SET_CURRENT_SEARCH_MATCH_EFFECT.of(null));
	return EFFECTS;
}

/**
 * コールアウトが現在折りたたみ中かを判定する
 * @param view - エディタビュー
 * @param callout - コールアウト情報
 * @returns 折りたたみ中なら true
 */
function IsTargetCalloutCollapsed(view: EditorView, callout: { calloutFrom: number; foldDefault: 'none' | 'collapsed' | 'expanded' }): boolean {
	// 折りたたみの上書き。フィールドが無ければ空で、既定の折りだけを見る
	const OVERRIDES = view.state.field(CALLOUT_FOLD_FIELD, false) ?? new Map<number, boolean>();
	return IsCalloutCollapsed(OVERRIDES, callout.calloutFrom, callout.foldDefault);
}

/**
 * 現在の検索一致範囲をクリアする
 * @param view - エディタビュー
 */
function ClearCurrentSearchMatch(view: EditorView): void {
	view.dispatch({ effects: GetClearSearchEffects(view) });
}

/**
 * 検索スクロール対象が同じかを判定する
 * @param left - 比較対象
 * @param right - 比較対象
 * @returns 同じ場合 true
 */
function IsSameSearchScrollTarget(left: SearchScrollTarget, right: SearchScrollTarget): boolean {
	// どちらかが一致なし。両方 null のときだけ同じとみなす
	if (!left || !right) {
		return left === right;
	}

	return left.from === right.from && left.to === right.to;
}

/**
 * 現在状態が指定スクロール対象をまだ指しているかを判定する
 * @param view - エディタビュー
 * @param target - スクロール対象
 * @returns 有効な対象の場合 true
 */
function IsActiveSearchScrollTarget(view: EditorView, target: SearchScrollTarget): boolean {
	return IsSameSearchScrollTarget(view.state.field(CURRENT_SEARCH_MATCH_FIELD), target);
}

/**
 * 現在ヒットの DOM 座標を取得する
 * @param view - エディタビュー
 * @returns 座標。未描画の場合 null
 */
function GetCurrentSearchMatchRect(view: EditorView): SearchScrollTargetRect | null {
	// 現在一致のハイライト要素。未描画なら null
	const ELEMENT = view.dom.querySelector('.tms-mde-search-current-match');
	// 要素が無い、または HTML 要素ではない
	if (!(ELEMENT instanceof HTMLElement)) {
		return null;
	}

	// 画面上の矩形。幅も高さも 0 なら未描画
	const RECT = ELEMENT.getBoundingClientRect();
	// 幅も高さも 0。どちらか一方でも大きさがあれば座標として使う
	if (RECT.height <= 0 && RECT.width <= 0) {
		return null;
	}

	// スクロール補正に使う縦範囲
	return {
		// 上端。単位は CSS ピクセル
		top: RECT.top,
		// 下端。単位は CSS ピクセル
		bottom: RECT.bottom
	};
}

/**
 * 現在ヒットの DOM が未描画の場合にカーソル座標を取得する
 * @param view - エディタビュー
 * @returns 座標。取得不可の場合 null
 */
function GetSearchCursorRect(view: EditorView): SearchScrollTargetRect | null {
	// 主選択。ハイライトが無いときの座標の基準
	const SELECTION = view.state.selection.main;
	// 選択開始、終了、head の順で画面座標を試す。どれも無ければ null
	const COORDS    = view.coordsAtPos(SELECTION.from, 1) ?? view.coordsAtPos(SELECTION.to, -1) ?? view.coordsAtPos(SELECTION.head);

	return COORDS
		? {
			// 上端。単位は CSS ピクセル
			top: COORDS.top,
			// 下端。単位は CSS ピクセル
			bottom: COORDS.bottom
		}
		: null;
}

/**
 * 現在の独自ハイライト一致を置換して次へ移動する
 * @param view - エディタビュー
 * @returns 置換した場合 true
 */
function ReplaceCurrentSearchMatch(view: EditorView): boolean {
	// いまハイライトしている一致。無ければ null で置換コマンドに任せる
	const CURRENT = view.state.field(CURRENT_SEARCH_MATCH_FIELD);
	// 独自ハイライトがあるときだけ、置換前にその範囲を実選択へ戻す
	if (CURRENT) {
		view.dispatch({
			effects: SET_CURRENT_SEARCH_MATCH_EFFECT.of(null),
			selection: EditorSelection.single(CURRENT.from, CURRENT.to)
		});
	}

	// 次の一致を置換できたか。できなければハイライトは付け直さない
	const HANDLED = replaceNext(view);
	// 置換できなかった
	if (!HANDLED) {
		return false;
	}

	// 置換後の主選択。空なら次のハイライトは付けない
	const SELECTION = view.state.selection.main;
	// 置換結果が範囲選択のときだけ、それを現在一致にする
	if (!SELECTION.empty) {
		SetCurrentSearchMatch(view, {
			from: SELECTION.from,
			to: SELECTION.to
		});
	}

	return true;
}

/**
 * すべて置換して現在一致範囲をクリアする
 * @param view - エディタビュー
 * @returns 置換した場合 true
 */
function ReplaceAllSearchMatches(view: EditorView): boolean {
	// すべて置換できたか。できなければハイライトは残す
	const HANDLED = replaceAll(view);
	// 置換できたときだけ現在一致を消す
	if (HANDLED) {
		ClearCurrentSearchMatch(view);
	}

	return HANDLED;
}

/**
 * 検索選択位置へ行番号ベースで直接スクロールする
 * @param view - エディタビュー
 * @param target - スクロール対象
 * @param isCanceled - キャンセル判定
 */
function ScrollSearchSelectionIntoView(view: EditorView, target: SearchScrollTarget, isCanceled: SearchScrollCancelCheck): void {
	// より新しい移動で無効、または対象がもう現在一致ではない。どちらかならスクロールしない
	if (isCanceled() || !IsActiveSearchScrollTarget(view, target)) {
		return;
	}

	// エディタのスクロール領域
	const SCROLLER = view.scrollDOM;
	// DOM から外れている、または高さが 0。どちらかなら測れない
	if (!SCROLLER.isConnected || SCROLLER.clientHeight <= 0) {
		return;
	}

	// 主選択。現在一致が無いときの位置
	const SELECTION      = view.state.selection.main;
	// いまの一致。無ければ選択位置へスクロールする
	const CURRENT_MATCH  = view.state.field(CURRENT_SEARCH_MATCH_FIELD);
	// 行塊を取る文書位置。一致が無ければ選択の開始
	const SCROLL_POS     = CURRENT_MATCH?.from ?? SELECTION.from;
	// その位置の行塊。上端が scrollTop の基準
	const LINE_BLOCK     = view.lineBlockAt(SCROLL_POS);
	// 上端から下げる量。可視高さの 35%。単位は CSS ピクセル
	const VIEWPORT_SHIFT = SCROLLER.clientHeight * SEARCH_SCROLL_VIEWPORT_RATIO;
	// これ以上動かせない scrollTop。内容が高さ以下なら 0
	const MAX_SCROLL_TOP = Math.max(0, SCROLLER.scrollHeight - SCROLLER.clientHeight);
	// 余白を引いて 0 から下端までに収めた scrollTop
	const TARGET_TOP     = Math.min(Math.max(0, LINE_BLOCK.top - VIEWPORT_SHIFT), MAX_SCROLL_TOP);

	SCROLLER.scrollTop = TARGET_TOP;
	view.requestMeasure();
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			CorrectSearchScrollFromDom(view, target, isCanceled);
		});
	});
}

/**
 * 実 DOM 座標を使って検索選択位置のスクロールを微調整する
 * @param view - エディタビュー
 * @param target - スクロール対象
 * @param isCanceled - キャンセル判定
 * @param attempts - 残り試行回数
 */
function CorrectSearchScrollFromDom(view: EditorView, target: SearchScrollTarget, isCanceled: SearchScrollCancelCheck, attempts = SEARCH_SCROLL_FINE_ATTEMPTS): void {
	// より新しい移動で無効、または対象がもう現在一致ではない。どちらかなら測らない
	if (isCanceled() || !IsActiveSearchScrollTarget(view, target)) {
		return;
	}

	view.requestMeasure<SearchScrollCorrectionMeasure>({
		key: SEARCH_SCROLL_CORRECTION_KEY,
		/**
		 * 選択位置の実 DOM 座標から追加スクロール量を計算する
		 * @param measuredView - エディタビュー
		 * @returns 補正情報
		 */
		read(measuredView) {
			// 計測の時点で無効、または対象が変わった。どちらかなら動かさない
			if (isCanceled() || !IsActiveSearchScrollTarget(measuredView, target)) {
				// 追加スクロールはせず、再計測もしない
				return {
					// 足す scrollTop。単位は CSS ピクセル。0 は動かさない
					delta: 0,
					// 高さがまだ安定していないときの再計測。ここでは打ち切る
					needsRetry: false
				};
			}

			// エディタのスクロール領域
			const SCROLLER = measuredView.scrollDOM;
			// DOM から外れている、または高さが 0。どちらかなら座標が無い
			if (!SCROLLER.isConnected || SCROLLER.clientHeight <= 0) {
				return {
					delta: 0,
					needsRetry: false
				};
			}

			// ハイライトの矩形。未描画ならカーソル座標。どちらも無ければ null
			const RECT = GetCurrentSearchMatchRect(measuredView) ?? GetSearchCursorRect(measuredView);
			// まだ描画されていない。残り試行があるときだけもう一度測る
			if (!RECT) {
				return {
					delta: 0,
					// 初回以外が残っているときだけ再計測する
					needsRetry: attempts > 1
				};
			}

			// スクロール領域の画面上の矩形
			const SCROLLER_RECT = SCROLLER.getBoundingClientRect();
			// これより上には置かない上端。余白は 24px
			const TOP_LIMIT     = SCROLLER_RECT.top + SEARCH_SCROLL_MARGIN_PX;
			// これより下にはみ出さない下端。余白は 24px
			const BOTTOM_LIMIT  = SCROLLER_RECT.bottom - SEARCH_SCROLL_MARGIN_PX;
			// 一致の上端を置きたい画面位置。可視高さの 35%
			const DESIRED_TOP   = SCROLLER_RECT.top + SCROLLER.clientHeight * SEARCH_SCROLL_VIEWPORT_RATIO;
			// 目標との差。正なら下へ動かす。単位は CSS ピクセル
			const DELTA         = RECT.top - DESIRED_TOP;
			// 差が 4px 以内で、かつ上下の余白にも収まっている。片方でも欠ければ動かす
			if (Math.abs(DELTA) <= 4 && RECT.top >= TOP_LIMIT && RECT.bottom <= BOTTOM_LIMIT) {
				return {
					delta: 0,
					needsRetry: false
				};
			}

			// まだ目標から外れているときの修正量
			return {
				// 足す scrollTop。単位は CSS ピクセル
				delta: DELTA,
				// 反映後にもう一度測るか。残り試行が 1 ならここで終える
				needsRetry: attempts > 1
			};
		},
		/**
		 * 追加スクロール量を反映する
		 * @param measure - 補正情報
		 * @param measuredView - エディタビュー
		 */
		write(measure, measuredView) {
			// 反映前に無効、または対象が変わった。どちらかなら scrollTop を変えない
			if (isCanceled() || !IsActiveSearchScrollTarget(measuredView, target)) {
				return;
			}

			// 1px を超える差だけ動かす。それ以下は誤差として残す
			if (Math.abs(measure.delta) > 1) {
				measuredView.scrollDOM.scrollTop += measure.delta;
			}

			// 再計測が必要で、かつ残り試行がある。片方だけでは繰り返さない
			if (measure.needsRetry && attempts > 1) {
				requestAnimationFrame(() => {
					CorrectSearchScrollFromDom(measuredView, target, isCanceled, attempts - 1);
				});
			}
		}
	});
}

/**
 * 検索移動後のスクロール補正プラグイン
 */
const SEARCH_SCROLL_PLUGIN = ViewPlugin.define((view) => {
	// 何回目の移動か。遅れた補正が古い移動なら捨てる
	let scrollGeneration = 0;

	// 選択反映を待つタイマー。予約が無ければ null
	let scrollTimer: ReturnType<typeof setTimeout> | null = null;

	/**
	 * 予約済みスクロールを取り消す
	 */
	const CANCEL_PENDING_SCROLL = (): void => {
		scrollGeneration += 1;
		// まだ発火していないタイマーがある
		if (scrollTimer !== null) {
			clearTimeout(scrollTimer);
			scrollTimer = null;
		}
	};

	return {
		/**
		 * エディタ更新を監視する
		 * @param update - 更新情報
		 */
		update(update: ViewUpdate): void {
			// 選択が変わっていない、または検索の移動ではない。どちらかならスクロールを予約しない
			if (!update.selectionSet || !update.transactions.some((transaction) => transaction.isUserEvent('select.search'))) {
				return;
			}

			CANCEL_PENDING_SCROLL();
			// この予約の世代。次の移動でずれたら補正しない
			const GENERATION = scrollGeneration;
			// 予約時点の一致。無ければ null で補正をやめる
			const TARGET     = view.state.field(CURRENT_SEARCH_MATCH_FIELD);
			scrollTimer      = setTimeout(() => {
				scrollTimer = null;
				requestAnimationFrame(() => {
					ScrollSearchSelectionIntoView(view, TARGET, () => GENERATION !== scrollGeneration);
				});
			}, SEARCH_SCROLL_DELAY_MS);
		},
		/**
		 * プラグイン破棄時に予約済みスクロールを取り消す
		 */
		destroy(): void {
			CANCEL_PENDING_SCROLL();
		}
	};
});

/**
 * TMS-MDEditor の検索拡張を生成する
 * @param settings - 検索設定
 * @returns 検索拡張
 */
export function CreateSearchExtensions(settings?: SearchSettings): Extension[] {
	return [
		SEARCH_BEHAVIOR_SETTINGS_FACET.of(settings),
		SEARCH_PANEL_MODE_FIELD,
		AUTO_EXPANDED_CALLOUT_FIELD,
		CURRENT_SEARCH_MATCH_FIELD,
		SEARCH_SCROLL_PLUGIN,
		search({
			top: true,
			/**
			 * 検索一致のスクロールは searchScrollPlugin 側で行う
			 * @param range - 一致範囲
			 * @returns スクロール効果
			 */
			scrollToMatch: () => NO_SEARCH_SCROLL_EFFECT.of(),
			/**
			 * 日本語検索パネルを生成する
			 * @param view - エディタビュー
			 * @returns 検索パネル
			 */
			createPanel: (view) => new TmsSearchPanel(view)
		})
	];
}

/**
 * 日本語 UI の検索・置換パネル
 */
class TmsSearchPanel implements Panel {
	/** パネルのルート。CodeMirror がこの要素をエディタの上へ置く */
	public readonly dom: HTMLElement;

	/** エディタ上部へ出す。false なら下部 */
	public readonly top = true;

	/** パネルの並び順。大きいほど後ろ */
	public readonly pos = 80;

	/** いまパネルが編集している検索条件 */
	private query: SearchQuery;

	/** 検索か置換か */
	private mode: SearchPanelMode;

	/** 検索文字列の入力 */
	private readonly SEARCH_INPUT: HTMLInputElement;

	/** 置換後文字列の入力 */
	private readonly REPLACE_INPUT: HTMLInputElement;

	/** 大文字小文字を区別するチェック */
	private readonly CASE_INPUT: HTMLInputElement;

	/** 正規表現として扱うチェック */
	private readonly REGEXP_INPUT: HTMLInputElement;

	/** 単語単位で探すチェック */
	private readonly WORD_INPUT: HTMLInputElement;

	/** 置換モードのときだけ出す行 */
	private readonly REPLACE_ROW: HTMLElement;

	/** 一致件数の表示 */
	private readonly MATCH_STATUS: HTMLElement;

	/** 正規表現のエラー表示 */
	private readonly ERROR_STATUS: HTMLElement;

	/** 検索中に無効にするボタン */
	private readonly ACTION_BUTTONS: HTMLButtonElement[] = [];

	/** パネルを開いたときのキャレット位置。次の一致の起点 */
	private readonly SEARCH_ANCHOR: number;

	/**
	 * 検索パネルを初期化する
	 * @param VIEW - エディタビュー
	 */
	public constructor(private readonly VIEW: EditorView) {
		this.query         = getSearchQuery(VIEW.state);
		this.mode          = VIEW.state.field(SEARCH_PANEL_MODE_FIELD);
		this.SEARCH_ANCHOR = VIEW.state.selection.main.from;

		this.SEARCH_INPUT = this.CreateTextInput('検索', 'search');
		this.SEARCH_INPUT.setAttribute('main-field', 'true');
		this.SEARCH_INPUT.value = this.query.search;

		this.REPLACE_INPUT       = this.CreateTextInput('置換後の文字列', 'replace');
		this.REPLACE_INPUT.value = this.query.replace;

		this.CASE_INPUT   = this.CreateCheckbox('case', this.query.caseSensitive);
		this.REGEXP_INPUT = this.CreateCheckbox('regexp', this.query.regexp);
		this.WORD_INPUT   = this.CreateCheckbox('word', this.query.wholeWord);

		this.MATCH_STATUS           = document.createElement('span');
		this.MATCH_STATUS.className = 'tms-mde-search-count';
		this.MATCH_STATUS.setAttribute('aria-live', 'polite');

		this.ERROR_STATUS           = document.createElement('div');
		this.ERROR_STATUS.className = 'tms-mde-search-error';
		this.ERROR_STATUS.setAttribute('role', 'alert');

		// 検索語と移動ボタンの行
		const FIND_ROW     = this.CreateFindRow();
		// 大文字、正規表現、単語単位の行
		const OPTIONS_ROW  = this.CreateOptionsRow();
		this.REPLACE_ROW   = this.CreateReplaceRow();
		// パネル全体。CodeMirror の検索パネルクラスに載せる
		this.dom           = document.createElement('div');
		this.dom.className = 'cm-search tms-mde-search-panel';
		// Escape と Enter をパネル操作へ渡す。ボタン上の Enter はボタン側に残す
		this.dom.addEventListener('keydown', (event) => {
			this.HandleKeydown(event);
		});
		this.dom.append(FIND_ROW, OPTIONS_ROW, this.REPLACE_ROW, this.ERROR_STATUS);

		this.BindInputs();
		this.Render();
	}

	/**
	 * パネルをマウントした直後に検索欄を選択する
	 */
	public mount(): void {
		this.SEARCH_INPUT.select();
	}

	/**
	 * エディタ更新をパネルへ反映する
	 * @param update - 更新情報
	 */
	public update(update: ViewUpdate): void {
		// 状態側の検索か置換。パネル表示と違えば合わせる
		const NEXT_MODE = update.state.field(SEARCH_PANEL_MODE_FIELD);
		// モードが変わったときだけパネル側を更新する
		if (NEXT_MODE !== this.mode) {
			this.mode = NEXT_MODE;
		}

		for (const TRANSACTION of update.transactions) {
			for (const EFFECT of TRANSACTION.effects) {
				// 外部の条件変更で、パネルの入力と違うときだけ取り込む。同じ条件では入らない
				if (EFFECT.is(setSearchQuery) && !EFFECT.value.eq(this.query)) {
					this.SetQuery(EFFECT.value);
				}
			}
		}

		this.Render();
	}

	/**
	 * 検索行を生成する
	 * @returns 検索行
	 */
	private CreateFindRow(): HTMLElement {
		// 検索入力と移動ボタンを横に並べる行
		const ROW     = document.createElement('div');
		ROW.className = 'tms-mde-search-row tms-mde-search-find-row';
		ROW.append(
			this.SEARCH_INPUT,
			this.CreateButton('前へ', '前の一致へ移動 (Shift+Enter)', () => MoveToSearchMatch(this.VIEW, 'previous')),
			this.CreateButton('次へ', '次の一致へ移動 (Enter)', () => MoveToSearchMatch(this.VIEW, 'next')),
			this.MATCH_STATUS,
			this.CreateButton('×', '検索パネルを閉じる', () => CloseOpenSearchPanel(this.VIEW), 'tms-mde-search-close')
		);
		return ROW;
	}

	/**
	 * 検索オプション行を生成する
	 * @returns オプション行
	 */
	private CreateOptionsRow(): HTMLElement {
		// 検索オプションを横に並べる行
		const ROW     = document.createElement('div');
		ROW.className = 'tms-mde-search-row tms-mde-search-options';
		ROW.append(this.CreateCheckboxLabel(this.CASE_INPUT, '大文字小文字を区別'), this.CreateCheckboxLabel(this.REGEXP_INPUT, '正規表現'), this.CreateCheckboxLabel(this.WORD_INPUT, '単語単位'));
		return ROW;
	}

	/**
	 * 置換行を生成する
	 * @returns 置換行
	 */
	private CreateReplaceRow(): HTMLElement {
		// 置換語と置換ボタンを横に並べる行。検索モードでは隠す
		const ROW     = document.createElement('div');
		ROW.className = 'tms-mde-search-row tms-mde-search-replace-row';
		ROW.append(
			this.REPLACE_INPUT,
			this.CreateButton('置換して次へ', '現在の一致を置換して次へ移動', () => ReplaceCurrentSearchMatch(this.VIEW)),
			this.CreateButton('すべて置換', 'すべての一致を置換', () => ReplaceAllSearchMatches(this.VIEW))
		);
		return ROW;
	}

	/**
	 * テキスト入力を生成する
	 * @param placeholder - プレースホルダー
	 * @param name - フィールド名
	 * @returns 入力要素
	 */
	private CreateTextInput(placeholder: string, name: string): HTMLInputElement {
		// 検索語か置換語の入力。名前でどちら側かを分ける
		const INPUT       = document.createElement('input');
		INPUT.type        = 'text';
		INPUT.name        = name;
		INPUT.placeholder = placeholder;
		INPUT.setAttribute('aria-label', placeholder);
		INPUT.className = 'cm-textfield tms-mde-search-input';
		return INPUT;
	}

	/**
	 * チェックボックスを生成する
	 * @param name - フィールド名
	 * @param checked - 初期状態
	 * @returns チェックボックス
	 */
	private CreateCheckbox(name: string, checked: boolean): HTMLInputElement {
		// 検索オプションのチェック。初期状態はいまのクエリ
		const INPUT   = document.createElement('input');
		INPUT.type    = 'checkbox';
		INPUT.name    = name;
		INPUT.checked = checked;
		return INPUT;
	}

	/**
	 * チェックボックスラベルを生成する
	 * @param input - チェックボックス
	 * @param text - ラベル
	 * @returns ラベル要素
	 */
	private CreateCheckboxLabel(input: HTMLInputElement, text: string): HTMLLabelElement {
		// チェックとその説明を一つのラベルにする
		const LABEL = document.createElement('label');
		LABEL.append(input, document.createTextNode(text));
		return LABEL;
	}

	/**
	 * ボタンを生成する
	 * @param text - 表示文言
	 * @param ariaLabel - アクセシブル名
	 * @param action - 実行処理
	 * @param className - 追加クラス
	 * @returns ボタン
	 */
	private CreateButton(text: string, ariaLabel: string, action: () => boolean, className?: string): HTMLButtonElement {
		// クリックで action を実行するボタン。追加クラスが無ければ検索ボタンの見た目だけ
		const BUTTON       = document.createElement('button');
		BUTTON.type        = 'button';
		BUTTON.textContent = text;
		BUTTON.className   = `cm-button${className ? ` ${className}` : ''}`;
		BUTTON.setAttribute('aria-label', ariaLabel);
		// クリックで渡された処理を実行する。戻り値はボタン側では見ない
		BUTTON.addEventListener('click', () => {
			action();
		});
		this.ACTION_BUTTONS.push(BUTTON);
		return BUTTON;
	}

	/**
	 * 入力変更を検索状態へ反映する
	 */
	private BindInputs(): void {
		/**
		 * 現在の入力値を検索状態へ反映する
		 */
		const COMMIT          = (): void => {
			this.CommitQuery();
		};
		/**
		 * 検索条件を反映して現在の一致へ移動する
		 */
		const COMMIT_AND_MOVE = (): void => {
			this.CommitQuery(true);
		};
		// 検索語の変更は条件を反映して現在の一致へ移す
		this.SEARCH_INPUT.addEventListener('input', COMMIT_AND_MOVE);
		// 置換語の変更は条件だけ反映し、キャレットは動かさない
		this.REPLACE_INPUT.addEventListener('input', COMMIT);
		// 大文字小文字の切替は条件を反映して一致へ移す
		this.CASE_INPUT.addEventListener('change', COMMIT_AND_MOVE);
		// 正規表現の切替は条件を反映して一致へ移す
		this.REGEXP_INPUT.addEventListener('change', COMMIT_AND_MOVE);
		// 単語単位の切替は条件を反映して一致へ移す
		this.WORD_INPUT.addEventListener('change', COMMIT_AND_MOVE);
	}

	/**
	 * 現在のフォーム値を検索クエリへ反映する
	 * @param moveToMatch - 検索一致へ移動する場合 true
	 */
	private CommitQuery(moveToMatch = false): void {
		// フォームから作った検索条件。空の検索語もありうる
		const QUERY = new SearchQuery({
			// 検索語。空なら件数は出さない
			search: this.SEARCH_INPUT.value,
			// 置換語。検索モードでも値は持つ
			replace: this.REPLACE_INPUT.value,
			// 大文字小文字を区別するか
			caseSensitive: this.CASE_INPUT.checked,
			// 正規表現として解釈するか
			regexp: this.REGEXP_INPUT.checked,
			// 単語単位で一致させるか
			wholeWord: this.WORD_INPUT.checked
		});
		// 直前と同じ条件。状態も移動もしない
		if (QUERY.eq(this.query)) {
			return;
		}

		this.query = QUERY;
		// 一致へ移動する指定のときだけ、条件更新と移動を同じトランザクションにする
		if (moveToMatch) {
			SetSearchQueryAndMoveFromPosition(this.VIEW, QUERY, this.SEARCH_ANCHOR, 'next');
			return;
		}

		this.VIEW.dispatch({ effects: setSearchQuery.of(QUERY) });
	}

	/**
	 * 外部から更新された検索クエリをフォームへ反映する
	 * @param query - 検索クエリ
	 */
	private SetQuery(query: SearchQuery): void {
		this.query                = query;
		this.SEARCH_INPUT.value   = query.search;
		this.REPLACE_INPUT.value  = query.replace;
		this.CASE_INPUT.checked   = query.caseSensitive;
		this.REGEXP_INPUT.checked = query.regexp;
		this.WORD_INPUT.checked   = query.wholeWord;
	}

	/**
	 * パネル内キーボード操作を処理する
	 * @param event - キーボードイベント
	 */
	private HandleKeydown(event: KeyboardEvent): void {
		// Escape はパネルを閉じる。入力の確定には使わない
		if (event.key === 'Escape') {
			event.preventDefault();
			CloseOpenSearchPanel(this.VIEW);
			return;
		}

		// Enter でない、またはボタン上の Enter。どちらかなら既定の動作に任せる
		if (event.key !== 'Enter' || event.target instanceof HTMLButtonElement) {
			return;
		}

		event.preventDefault();
		MoveToSearchMatch(this.VIEW, event.shiftKey ? 'previous' : 'next');
	}

	/**
	 * モード、件数、エラー表示を更新する
	 */
	private Render(): void {
		this.REPLACE_ROW.hidden = this.mode !== 'replace' || this.VIEW.state.readOnly;

		// 正規表現のときだけ構文エラー。正規表現でなければ null
		const REGEXP_ERROR            = this.query.regexp ? GetRegularExpressionError(this.query.search) : null;
		this.ERROR_STATUS.textContent = REGEXP_ERROR ?? '';
		this.ERROR_STATUS.hidden      = REGEXP_ERROR === null;

		// 現在位置と総数。ヒットが無いときは両方 0
		const STATUS                  = CountSearchMatches(this.VIEW.state, this.query);
		this.MATCH_STATUS.textContent = this.query.search ? `${STATUS.current} / ${STATUS.total}` : '0 / 0';

		// クエリが無効なら閉じる以外のボタンを止める
		const DISABLED = !this.query.valid;
		for (const BUTTON of this.ACTION_BUTTONS) {
			// 閉じるボタン以外を無効化する。閉じるは無効クエリでも押せる
			if (!BUTTON.classList.contains('tms-mde-search-close')) {
				BUTTON.disabled = DISABLED;
			}
		}
	}
}
