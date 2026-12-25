/**
 * ライブプレビューの装飾、チェックボックス、外部リンクのクリックとホバーを一つの拡張にまとめる
 * 文書の保存は持たず、各コレクタの結果を DecorationSet にしてエディタへ渡す
 * @file
 */
import { Decoration, type DecorationSet, EditorView, ViewPlugin } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode } from '@lezer/common';
import { type EditorState, type Extension, StateEffect, StateField } from '@codemirror/state';
import type { ListNumberingSettings, ViewMode } from '../types/app';
import { BRIDGE_METHOD, InvokeBridge } from '../bridge';
import { BuildToggleTaskMarkerTransaction } from '../editor/checkboxToggle';
import { NormalizeCaretSelection } from '../editor/caretNormalize';
import { CODE_LANGUAGE_READY_EFFECT } from '../editor/inlineCodeHighlight';
import { CollectBlockDecorationEntries } from './blockWidgets';
import { CALLOUT_FOLD_FIELD, SET_CALLOUT_FOLD_EFFECT } from './calloutFold';
import { CalloutCollapseWidget, FilterEntriesOutsideCollapseRanges } from './calloutFoldWidget';
import { CollectSourceLineNumbers, IsPreviewLineNumber } from './cursorLine';
import { CreateDocumentContextExtensions, SET_DOCUMENT_CONTEXT_EFFECT, type DocumentContext } from './documentContext';
import { CollectCustomDecorationEntries, CreateCustomDecorationsExtensions, SET_CUSTOM_DECORATIONS_EFFECT, type CompiledCustomDecorationRule } from './customDecorations';
import { CollectHtmlDecorationEntries } from './htmlInline';
import { BuildDecorationSet, CollectInlineDecorationEntries, CollectLinkLabelRanges, ExtractLinkUrl } from './inlineDecorations';
import { CollectLineDecorationEntries } from './lineDecorations';
import { LIST_NUMBERING_FACET } from './orderedListLabels';
import { CollectTagDecorationEntries } from './tagDecorations';
import { TABLE_HISTORY_FOCUS_EXTENSION } from './tableWidget';

export { SET_DOCUMENT_CONTEXT_EFFECT, SET_CUSTOM_DECORATIONS_EFFECT, type DocumentContext };
export type { CompiledCustomDecorationRule };

// ----------------------------------------------
// 外部リンクのホバー
// ----------------------------------------------
/** 外部リンク上でポインタにする、エディタ根のクラス。実行中は変えない */
const EXTERNAL_LINK_HOVER_CLASS = 'tms-mde-cm-link-hover';

/** ホバー中の外部リンク範囲。ホバーが無ければ null。文書が変わると消す */
type HoveredExternalLinkRange = {
	from: number;
	to: number;
} | null;

/**
 * 表示モードをエディタ状態へ反映する Effect
 */
export const SET_VIEW_MODE_EFFECT = StateEffect.define<ViewMode>();

/** ホバー中の外部リンク範囲を置き換える Effect。null で消す */
const SET_HOVERED_EXTERNAL_LINK_RANGE_EFFECT = StateEffect.define<HoveredExternalLinkRange>();

/** ホバー中リンクの mark を保持する StateField。文書変更で消える */
const HOVERED_EXTERNAL_LINK_DECORATIONS_FIELD = StateField.define<DecorationSet>({
	/**
	 * 初期 Decoration を生成する
	 * @returns 初期 Decoration
	 */
	create() {
		return Decoration.none;
	},
	/**
	 * hover範囲変更をDecorationへ反映する
	 * @param value - 現在値
	 * @param transaction - トランザクション
	 * @returns hover範囲変更をDecorationへ反映する
	 */
	update(value, transaction) {
		for (const EFFECT of transaction.effects) {
			// ホバー範囲の Effect だけ mark を組み直す
			if (EFFECT.is(SET_HOVERED_EXTERNAL_LINK_RANGE_EFFECT)) {
				// ホバー中の範囲。ホバーが無ければ null
				const RANGE = EFFECT.value;
				// 範囲が無い、または空のときは mark を消す。どちらか一方でも none
				if (!RANGE || RANGE.from >= RANGE.to) {
					return Decoration.none;
				}

				return Decoration.set([Decoration.mark({ class: 'cm-md-link cm-md-link-hovered' }).range(RANGE.from, RANGE.to)]);
			}
		}

		// 本文が変わったホバー範囲は、位置がずれるので消す
		if (transaction.docChanged) {
			return Decoration.none;
		}

		return value;
	},
	/**
	 * エディタへ Decoration を提供する
	 * @param field - フィールド
	 * @returns エディタへ Decoration を提供する
	 */
	provide: (field) => EditorView.decorations.from(field)
});

/**
 * エディタ状態に保持する表示モード
 */
export const VIEW_MODE_FIELD = StateField.define<ViewMode>({
	/**
	 * 初期値を生成する
	 * @returns 初期値
	 */
	create() {
		return 'source';
	},
	/**
	 * Effect に応じて更新する
	 * @param value - 現在値
	 * @param transaction - トランザクション
	 * @returns Effect に応じて更新する
	 */
	update(value, transaction) {
		for (const EFFECT of transaction.effects) {
			// 表示モード Effect があるときだけ、その値へ切り替える
			if (EFFECT.is(SET_VIEW_MODE_EFFECT)) {
				return EFFECT.value;
			}
		}

		return value;
	}
});

/**
 * ライブプレビュー用 Decoration を構築する
 * 行構造に影響する replace を含むため、ViewPlugin ではなく StateField から供給する
 * @param state - エディタ状態
 * @returns ライブプレビュー用 Decoration
 */
function BuildLivePreviewDecorations(state: EditorState): DecorationSet {
	// 現在の表示モード。フィールドが無ければソース表示
	const VIEW_MODE = state.field(VIEW_MODE_FIELD, false) ?? 'source';
	// ライブプレビュー以外では行装飾を作らない
	if (VIEW_MODE !== 'live-preview') {
		return Decoration.none;
	}

	try {
		// ソース表示のまま残す行。プレビュー行だけ記法を隠す
		const SOURCE_LINES = CollectSourceLineNumbers(state);
		// 各コレクタの装飾。プレビュー行クラスは後から足す
		const ENTRIES      = [...CollectInlineDecorationEntries(state), ...CollectTagDecorationEntries(state, new Set()), ...CollectHtmlDecorationEntries(state), ...CollectCustomDecorationEntries(state, SOURCE_LINES), ...CollectLineDecorationEntries(state, SOURCE_LINES), ...CollectBlockDecorationEntries(state, SOURCE_LINES)];

		for (let lineNumber = 1; lineNumber <= state.doc.lines; lineNumber += 1) {
			// ソース行にはプレビュー用の行クラスを付けない
			if (!IsPreviewLineNumber(lineNumber, SOURCE_LINES)) {
				continue;
			}

			// クラスを付ける行。ポイント装飾なので位置は行頭
			const LINE = state.doc.line(lineNumber);
			// プレビュー行の行クラス
			ENTRIES.push({
				// 行頭。ポイント装飾なので to と同じ
				from: LINE.from,
				// 行頭。ポイント装飾なので from と同じ
				to: LINE.from,
				// プレビュー行の見た目
				decoration: Decoration.line({ class: 'cm-live-preview-line' })
			});
		}

		return BuildDecorationSet(FilterEntriesOutsideCollapseRanges(ENTRIES));
	} catch {
		// 装飾構築失敗でトランザクション全体を落とさない
		return Decoration.none;
	}
}

/**
 * ライブプレビュー装飾を保持する StateField
 */
const LIVE_PREVIEW_DECORATIONS_FIELD = StateField.define<DecorationSet>({
	/**
	 * 初期 Decoration を生成する
	 * @param state - エディタ状態
	 * @returns 初期 Decoration
	 */
	create(state) {
		return BuildLivePreviewDecorations(state);
	},
	/**
	 * ドキュメント・選択・モード・折りたたみ変更時に再構築する
	 * @param value - 現在値
	 * @param transaction - トランザクション
	 * @returns ドキュメント・選択・モード・折りたたみ変更時に再構築する
	 */
	update(value, transaction) {
		// 表示モードが切り替わったか
		const VIEW_MODE_CHANGED = transaction.effects.some((effect) => effect.is(SET_VIEW_MODE_EFFECT));
		// コールアウトの折りたたみが変わったか
		const FOLD_CHANGED      = transaction.effects.some((effect) => effect.is(SET_CALLOUT_FOLD_EFFECT));
		// 文書パスや画像読み込みの文脈が変わったか
		const CONTEXT_CHANGED   = transaction.effects.some((effect) => effect.is(SET_DOCUMENT_CONTEXT_EFFECT));
		// カスタム装飾ルールが変わったか
		const CUSTOM_CHANGED    = transaction.effects.some((effect) => effect.is(SET_CUSTOM_DECORATIONS_EFFECT));
		// 採番ルールが変わったか。設定の再構成で内容が同じなら、Facet は前と同じ値を返すので false
		const NUMBERING_CHANGED = transaction.startState.facet(LIST_NUMBERING_FACET) !== transaction.state.facet(LIST_NUMBERING_FACET);
		// 本文、選択、モード、折りたたみ、文脈、装飾、採番、言語のどれかが変わったとき再構築する
		if (transaction.docChanged || transaction.selection || VIEW_MODE_CHANGED || FOLD_CHANGED || CONTEXT_CHANGED || CUSTOM_CHANGED || NUMBERING_CHANGED || transaction.effects.some((effect) => effect.is(CODE_LANGUAGE_READY_EFFECT))) {
			return BuildLivePreviewDecorations(transaction.state);
		}

		return value;
	},
	/**
	 * エディタへ Decoration を提供する
	 * @param field - フィールド
	 * @returns エディタへ Decoration を提供する
	 */
	provide: (field) => EditorView.decorations.from(field)
});

/**
 * 指定範囲に触れる、折りたたみ中のコールアウトが隠している範囲を返す
 * 記法や折りたたみ状態から計算し直さず、いま画面へ出している装飾を読む。ソース表示では何も隠れていない
 * @param state - エディタ状態。ライブプレビューの拡張が無ければ空配列になる
 * @param from - 調べる範囲の開始位置。隠れた範囲の端と接するだけでも触れているとみなす
 * @param to - 調べる範囲の終端位置。from と同じでもよい
 * @returns 隠れた範囲。from はタイトル行の行末、to はコールアウトの末尾。無ければ空配列
 */
export function FindCollapsedCalloutBodyRanges(state: EditorState, from: number, to: number): Array<{ from: number; to: number }> {
	// 隠れた範囲。入れ子のコールアウトでは、外側と内側の両方が入ることがある
	const RANGES: Array<{ from: number; to: number }> = [];
	state.field(LIVE_PREVIEW_DECORATIONS_FIELD, false)?.between(from, to, (rangeFrom, rangeTo, decoration) => {
		// コールアウトの本文を隠す装飾だけを集める。表や画像の置き換えは含めない
		if (decoration.spec.widget instanceof CalloutCollapseWidget) {
			// 隠れた範囲 1 件。装飾の位置をそのまま使う
			RANGES.push({
				// 隠れ始める位置。タイトル行の行末
				from: rangeFrom,
				// 隠れ終わる位置。コールアウトの末尾
				to: rangeTo
			});
		}
	});
	return RANGES;
}

/**
 * キャレット補正を実行してよい更新か判定する
 * @param docChanged - 本文変更あり
 * @param selectionSet - 選択変更あり
 * @param compositionStarted - IME composition 開始中か
 * @returns 補正可能な場合 true
 */
export function ShouldNormalizeCaretAfterUpdate(docChanged: boolean, selectionSet: boolean, compositionStarted: boolean): boolean {
	return !docChanged && selectionSet && !compositionStarted;
}

/**
 * 行末はみ出しキャレットを正規化するリスナー
 */
const CARET_NORMALIZE_LISTENER = EditorView.updateListener.of((update) => {
	// 文字入力直後は compositionstart より先に docChanged が届く場合がある
	// この時点で selection を再設定すると先頭のローマ字が確定・重複するため、
	// 本文変更を含む更新では補正しない
	if (!ShouldNormalizeCaretAfterUpdate(update.docChanged, update.selectionSet, update.view.compositionStarted)) {
		return;
	}

	// 自身の正規化トランザクションでは再入しない
	if (update.transactions.some((transaction) => transaction.isUserEvent('select.normalize'))) {
		return;
	}

	// composition DOM の途中で選択を再設定すると、行頭の最初のローマ字が重複する
	// 行末はみ出しを直した選択。直す必要が無ければ null
	const NORMALIZED = NormalizeCaretSelection(update.state);
	// 補正が無い更新では選択を再設定しない
	if (!NORMALIZED) {
		return;
	}

	// 補正した選択だけを置き換える。本文は変えない
	update.view.dispatch({
		// 行末へ収めた選択
		selection: NORMALIZED,
		// この正規化自身では再入しないための印
		userEvent: 'select.normalize'
	});
});

/**
 * イベントターゲットから最寄りの HTMLElement を取得する
 * @param target - イベントターゲット
 * @returns イベントターゲットから最寄りの HTMLElement 。無ければ null
 */
export function GetElementFromEventTarget(target: EventTarget | null): HTMLElement | null {
	// 実行環境に HTMLElement があり、かつターゲット自身が要素のときだけそれを返す。どちらか一方では次の判定へ進む
	if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
		return target;
	}

	// ノードなら親要素を返す。親が無ければ null
	if (typeof Node !== 'undefined' && target instanceof Node) {
		return target.parentElement;
	}

	// 要素でないターゲットが持つ親。無ければ undefined
	const PARENT_ELEMENT = (target as { parentElement?: unknown } | null)?.parentElement;
	// 親があり、かつ HTMLElement が無い環境か親が要素のとき返す。親が無いときは返さない
	if (PARENT_ELEMENT && (typeof HTMLElement === 'undefined' || PARENT_ELEMENT instanceof HTMLElement)) {
		return PARENT_ELEMENT as HTMLElement;
	}

	return null;
}

/**
 * イベントターゲットから標準 Markdown リンク要素を取得する
 * @param target - イベントターゲット
 * @returns イベントターゲットから標準 Markdown リンク要素。無ければ null
 */
export function FindMarkdownLinkElement(target: EventTarget | null): HTMLElement | null {
	// イベントから辿った要素。取れなければ以降は null
	const ELEMENT = GetElementFromEventTarget(target);
	// 最寄りの標準リンク要素。closest が無ければ undefined
	const LINK    = ELEMENT?.closest?.('.cm-md-link');
	// リンク要素まで辿れなければ null
	if (!LINK) {
		return null;
	}

	// HTMLElement が無い環境か、リンクが要素ならそれを返す。どちらでもなければ null
	if (typeof HTMLElement === 'undefined' || LINK instanceof HTMLElement) {
		return LINK as HTMLElement;
	}

	return null;
}

/**
 * 外部起動対象の URL か判定する
 * @param href - URL
 * @returns 外部起動対象の URL なら true
 */
export function IsSupportedExternalLinkUrl(href: string): boolean {
	try {
		// パースできた URL。相対パスや不正な文字列は catch へ落ちる
		const PARSED_URL = new URL(href);
		return PARSED_URL.protocol === 'http:' || PARSED_URL.protocol === 'https:';
	} catch {
		return false;
	}
}

/**
 * 文書位置から標準 Markdown リンクの URL を取得する
 * @param state - エディタ状態
 * @param pos - 文書位置
 * @returns 文書位置から標準 Markdown リンクの URL 。無ければ null
 */
export function FindMarkdownLinkUrlAtPosition(state: EditorState, pos: number): string | null {
	return FindMarkdownLinkAtPosition(state, pos)?.href ?? null;
}

/**
 * 文書位置から標準 Markdown リンク情報を取得する
 * @param state - エディタ状態
 * @param pos - 文書位置
 * @returns 文書位置から標準 Markdown リンク情報。無ければ null
 */
export function FindMarkdownLinkAtPosition(state: EditorState, pos: number): { href: string; from: number; to: number } | null {
	// 位置の内側のノード。リンクまで辿れなければ null
	let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1);
	while (node) {
		// リンクノードに当たったときだけ URL と表示範囲を返す
		if (node.name === 'Link') {
			// リンク先。URL ノードが無ければ空文字
			const HREF = ExtractLinkUrl(state, node);
			// リンク先が空なら、位置がリンクの中でも情報は返さない
			if (!HREF) {
				return null;
			}

			// 位置を含む表示範囲。無ければ最初のラベル。ラベル自体が無ければ undefined
			const LABEL_RANGE = CollectLinkLabelRanges(node).find((range) => pos >= range.from && pos <= range.to) ?? CollectLinkLabelRanges(node)[0];
			// 表示範囲が取れなければリンク情報にしない
			if (!LABEL_RANGE) {
				return null;
			}

			// 外部起動とホバーに使うリンク
			return {
				// リンク先。空ではここに来ない
				href: HREF,
				// 表示ラベルの開始
				from: LABEL_RANGE.from,
				// 表示ラベルの終端
				to: LABEL_RANGE.to
			};
		}

		node = node.parent;
	}

	return null;
}

/**
 * マウスイベントから標準 Markdown リンクの URL を取得する
 * @param view - エディタビュー
 * @param event - マウスイベント
 * @returns マウスイベントから標準 Markdown リンクの URL 。無ければ null
 */
export function FindMarkdownLinkUrlFromMouseEvent(view: EditorView, event: MouseEvent): string | null {
	// クリック位置のリンク要素。無ければ undefined
	const LINK_ELEMENT = FindMarkdownLinkElement(event.target);
	// 要素に data-href があるときは構文木を見ない
	if (LINK_ELEMENT?.dataset.href) {
		return LINK_ELEMENT.dataset.href;
	}

	// 座標から求めた文書位置。座標がエディタ外なら null
	const POS = view.posAtCoords({
		// 画面上の横位置
		x: event.clientX,
		// 画面上の縦位置
		y: event.clientY
	});
	// 文書位置が取れなければ URL も取れない
	if (POS === null) {
		return null;
	}

	return FindMarkdownLinkUrlAtPosition(view.state, POS);
}

/**
 * マウスイベントから標準 Markdown リンク情報を取得する
 * @param view - エディタビュー
 * @param event - マウスイベント
 * @returns マウスイベントから標準 Markdown リンク情報。無ければ null
 */
export function FindMarkdownLinkFromMouseEvent(view: EditorView, event: MouseEvent): { href: string; from: number; to: number } | null {
	// 座標から求めた文書位置。座標がエディタ外なら null
	const POS = view.posAtCoords({
		// 画面上の横位置
		x: event.clientX,
		// 画面上の縦位置
		y: event.clientY
	});
	// 文書位置が取れなければリンク情報も取れない
	if (POS === null) {
		return null;
	}

	return FindMarkdownLinkAtPosition(view.state, POS);
}

/**
 * Ctrl+クリックで外部リンクを開き、CodeMirrorの選択移動より先にイベントを止める
 * @param view - エディタビュー
 * @param event - マウスイベント
 * @returns Ctrl+クリックで外部リンクを開き、CodeMirrorの選択移動より先にイベントを止めるなら true
 */
export function HandleExternalLinkMouseDown(view: EditorView, event: MouseEvent): boolean {
	// 左ボタンでない、または Ctrl が無いときは開かない。どちらか一方でも false
	if (event.button !== 0 || !event.ctrlKey) {
		return false;
	}

	// クリック位置のリンク先。リンクでなければ null
	const HREF = FindMarkdownLinkUrlFromMouseEvent(view, event);
	// リンク先が無い、または http(s) でないときは開かない。どちらか一方でも false
	if (!HREF || !IsSupportedExternalLinkUrl(HREF)) {
		return false;
	}

	event.preventDefault();
	event.stopPropagation();
	void InvokeBridge(BRIDGE_METHOD.shellOpenExternal, { url: HREF });
	return true;
}

/**
 * マウス位置が外部リンク上なら pointer 用クラスを切り替える
 * @param view - エディタビュー
 * @param event - マウスイベント
 * @returns マウス位置が外部リンク上なら pointer 用クラスなら true
 */
export function UpdateExternalLinkHoverCursor(view: EditorView, event: MouseEvent): boolean {
	// マウス位置のリンク。無ければ null
	const LINK        = FindMarkdownLinkFromMouseEvent(view, event);
	// リンクがあり、かつ http(s) のときだけホバーを付ける。どちらか一方が欠けても false
	const LINK_ACTIVE = LINK !== null && IsSupportedExternalLinkUrl(LINK.href);
	view.dom.classList.toggle(EXTERNAL_LINK_HOVER_CLASS, LINK_ACTIVE);
	// ホバー範囲を置き換える。外部リンクでなければ null で消す
	view.dispatch({
		// ホバー mark 用の Effect。リンクでなければ範囲を消す
		effects: SET_HOVERED_EXTERNAL_LINK_RANGE_EFFECT.of(
			LINK_ACTIVE
				? {
					// 表示ラベルの開始
					from: LINK.from,
					// 表示ラベルの終端
					to: LINK.to
				}
				: null
		)
	});
	return LINK_ACTIVE;
}

/** 外部リンクの押下、移動、離脱を capture で受ける ViewPlugin */
const EXTERNAL_LINK_MOUSE_DOWN_PLUGIN = ViewPlugin.define((view) => {
	/**
	 * capture段階で外部リンクを処理する
	 * @param event - マウスイベント
	 */
	const ON_MOUSE_DOWN = (event: MouseEvent): void => {
		HandleExternalLinkMouseDown(view, event);
	};

	/**
	 * 外部リンク上のカーソル形状を切り替える
	 * @param event - マウスイベント
	 */
	const ON_MOUSE_MOVE = (event: MouseEvent): void => {
		UpdateExternalLinkHoverCursor(view, event);
	};

	/**
	 * エディタ外へ出たらカーソル形状を戻す
	 */
	const ON_MOUSE_LEAVE = (): void => {
		view.dom.classList.remove(EXTERNAL_LINK_HOVER_CLASS);
		view.dispatch({ effects: SET_HOVERED_EXTERNAL_LINK_RANGE_EFFECT.of(null) });
	};

	// 左ボタンの Ctrl+クリックで外部リンクを開く。capture なので選択移動より先に止める
	view.dom.addEventListener('mousedown', ON_MOUSE_DOWN, true);
	// 移動のたびに、外部リンク上ならポインタ用クラスを切り替える
	view.dom.addEventListener('mousemove', ON_MOUSE_MOVE);
	// エディタから出たらホバークラスと範囲を消す
	view.dom.addEventListener('mouseleave', ON_MOUSE_LEAVE);

	return {
		/**
		 * capture listener を解除する
		 */
		destroy(): void {
			view.dom.removeEventListener('mousedown', ON_MOUSE_DOWN, true);
			view.dom.removeEventListener('mousemove', ON_MOUSE_MOVE);
			view.dom.removeEventListener('mouseleave', ON_MOUSE_LEAVE);
			view.dom.classList.remove(EXTERNAL_LINK_HOVER_CLASS);
		}
	};
});

// ----------------------------------------------
// 拡張の組み立て
// ----------------------------------------------
/**
 * ライブプレビュー拡張を生成する
 * @param initialViewMode - 初期表示モード
 * @param documentContext - ドキュメント文脈。省略可
 * @param customDecorations - カスタム装飾ルール。省略可
 * @param listNumbering - 番号付きリストの階層ごとの採番ルール。省略時は Facet の既定
 * @returns ライブプレビュー拡張
 */
export function CreateLivePreviewExtensions(initialViewMode: ViewMode, documentContext?: DocumentContext, customDecorations: CompiledCustomDecorationRule[] = [], listNumbering?: ListNumberingSettings): Extension[] {
	return [
		VIEW_MODE_FIELD.init(() => initialViewMode),
		...(listNumbering ? [LIST_NUMBERING_FACET.of(listNumbering)] : []),
		HOVERED_EXTERNAL_LINK_DECORATIONS_FIELD,
		...CreateDocumentContextExtensions(
			documentContext ?? {
				// 文脈が渡されないときのパス。未保存と同じ
				filePath: null,
				// 文脈が渡されないときはリモート画像の読み込みを許可する
				loadRemoteImages: true
			}
		),
		...CreateCustomDecorationsExtensions(customDecorations),
		CALLOUT_FOLD_FIELD,
		EditorView.editorAttributes.compute([VIEW_MODE_FIELD], (state): Record<string, string> => {
			// 現在の表示モード。フィールドが無ければソース表示
			const MODE = state.field(VIEW_MODE_FIELD, false) ?? 'source';
			// ライブプレビュー以外ではエディタ根にクラスを付けない
			if (MODE !== 'live-preview') {
				return {};
			}

			return { class: 'tms-mde-cm-live-preview' };
		}),
		LIVE_PREVIEW_DECORATIONS_FIELD,
		TABLE_HISTORY_FOCUS_EXTENSION,
		CARET_NORMALIZE_LISTENER,
		EXTERNAL_LINK_MOUSE_DOWN_PLUGIN,
		EditorView.domEventHandlers({
			/**
			 * チェックボックストグル / コールアウト折りたたみ
			 * 名前は CodeMirror が DOM のイベント名として読むため、小文字の mousedown から変えない
			 * @param event - マウスイベント
			 * @param view - エディタビュー
			 * @returns チェックボックストグル / コールアウト折りたたみなら true
			 */
			mousedown(event, view) {
				// 左ボタン以外の押下は、折りたたみもチェックも扱わない
				if (event.button !== 0) {
					return false;
				}

				// 押下位置の要素。取れなければ何もしない
				const TARGET = GetElementFromEventTarget(event.target);
				// 要素が無ければエディタの選択へ返す
				if (!TARGET) {
					return false;
				}

				// 最寄りの折りたたみボタン。無ければ null
				const FOLD_BUTTON = TARGET.closest('.cm-md-callout-fold');
				// 折りたたみボタンのときだけ、上書きを反転する
				if (FOLD_BUTTON instanceof HTMLElement) {
					// dataset の開始位置。未設定なら undefined
					const FROM_TEXT = FOLD_BUTTON.dataset.calloutFrom;
					// 開始位置。文字列が無ければ NaN で、有限チェックに落ちる
					const FROM      = FROM_TEXT ? Number(FROM_TEXT) : Number.NaN;
					// 開始位置が数値でないボタンは折りたたみを変えない
					if (!Number.isFinite(FROM)) {
						return false;
					}

					// 開始位置から折りたたみ上書き。フィールドが無ければ空
					const OVERRIDES = view.state.field(CALLOUT_FOLD_FIELD, false) ?? new Map();
					// この位置の上書き。無ければ undefined で、ボタンの aria を見る
					const CURRENT   = OVERRIDES.get(FROM);
					// 次に書く折りたたみ。上書きが無ければ、いま折りたたみ中なら true
					const COLLAPSED = CURRENT === undefined ? FOLD_BUTTON.getAttribute('aria-expanded') === 'false' : CURRENT;
					event.preventDefault();
					// このコールアウトの折りたたみを反転する
					view.dispatch({
						// 折りたたみ上書き。位置と次の状態
						effects: SET_CALLOUT_FOLD_EFFECT.of({
							// blockquote の開始位置
							from: FROM,
							// いまの状態の反転。上書きが無いときは aria の反転
							collapsed: !COLLAPSED
						})
					});
					return true;
				}

				// 最寄りのチェックボックス。無ければ null
				const CHECKBOX = TARGET.closest('.cm-md-checkbox');
				// チェックボックスのときだけタスク記法を反転する
				if (CHECKBOX instanceof HTMLElement) {
					// チェックボックスに対応する文書位置
					const POS  = view.posAtDOM(CHECKBOX);
					// タスク記法を反転する変更。記法が無ければ null
					const SPEC = BuildToggleTaskMarkerTransaction(view.state, POS);
					// 反転する記法が無ければ選択へ返す
					if (!SPEC) {
						return false;
					}

					event.preventDefault();
					view.dispatch(SPEC);
					return true;
				}

				return false;
			}
		})
	];
}
