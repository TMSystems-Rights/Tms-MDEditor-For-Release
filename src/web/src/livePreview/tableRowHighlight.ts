/**
 * Markdown の表で、行マーカー（`<tms-mark-success />` など）を書いた本体行に付ける CSS クラスを決め、表示している行へ付け直す
 * マーカーはどの列に書いてもよい。セルの表示からは隠し、ソースには残す
 * 色とアイコンは、エディタは base.css と livePreview.css、書き出しは exportCss.ts が、付けたクラスを見て決める
 * @file
 */
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode, SyntaxNodeRef } from '@lezer/common';
import { ParseHtmlTag } from './htmlSanitizer';

// ==============================================
// 行マーカーの定義
// ==============================================

/** 行マーカー 1 種類。行に書く要素名と、その行（tr）に付ける CSS クラスの対 */
type TableRowMarker = {
	/** 行に書く要素名。小文字 */
	tagName: string;
	/** 行に付ける CSS クラス */
	className: string;
};

/**
 * 行マーカーの一覧。並び順が、行に付けるクラスの順になる
 * Obsidian の自作プラグイン TMS TableRow Highlighter と同じ要素名とクラス名にし、同じ CSS スニペットを使えるようにする。実行中は変わらない
 */
const TABLE_ROW_MARKERS: readonly TableRowMarker[] = [
	// 成功を表す行
	{
		// 行に書く要素名
		tagName: 'tms-mark-success',
		// 行に付ける CSS クラス
		className: 'tms-highlight-row-success'
	},
	// 注意を表す行
	{
		// 行に書く要素名
		tagName: 'tms-mark-warn',
		// 行に付ける CSS クラス
		className: 'tms-highlight-row-warn'
	},
	// 誤りを表す行
	{
		// 行に書く要素名
		tagName: 'tms-mark-error',
		// 行に付ける CSS クラス
		className: 'tms-highlight-row-error'
	},
	// 情報を表す行
	{
		// 行に書く要素名
		tagName: 'tms-mark-info',
		// 行に付ける CSS クラス
		className: 'tms-highlight-row-info'
	}
];

/** HTML タグ 1 つが行マーカーだったときの、一致した定義とタグの種類 */
type TableRowMarkerMatch = {
	/** 一致した行マーカー */
	marker: TableRowMarker;
	/** 閉じタグ（`</tms-mark-success>`）なら true。行にクラスは付けないが、表示からは隠す */
	isClose: boolean;
};

/** 行マーカーで付けるすべての CSS クラス。付け直す前に、前回の分を外すために使う */
export const TABLE_ROW_HIGHLIGHT_CLASSES: readonly string[] = TABLE_ROW_MARKERS.map((marker) => marker.className);

// ==============================================
// マーカーの判定
// ==============================================

/**
 * HTML タグ 1 つから、行マーカーの定義を探す
 * @param raw - HTML タグのソース。前後の空白は無視する
 * @returns 一致した行マーカー。タグの形でないか、行マーカーの要素名でないときは null
 */
function FindTableRowMarker(raw: string): TableRowMarkerMatch | null {
	// タグの解析結果。タグの形でなければ null
	const PARSED = ParseHtmlTag(raw);
	// タグの形でないものは、行マーカーにならない
	if (!PARSED) {
		return null;
	}

	// 要素名が一致する行マーカー。無ければ undefined
	const MARKER = TABLE_ROW_MARKERS.find((item) => item.tagName === PARSED.name);
	// 行マーカー以外の要素は対象にしない
	if (!MARKER) {
		return null;
	}

	// 一致した行マーカーと、閉じタグかどうか
	return {
		// 一致した行マーカー
		marker: MARKER,
		// 閉じタグ（`</tms-mark-success>`）なら true。行にクラスは付けないが、表示からは隠す
		isClose: PARSED.kind === 'close'
	};
}

/**
 * HTML タグが行マーカーの要素か判定する。開始、閉じ、自己閉じのどれでも true
 * セルの表示から隠すタグかどうかに使う
 * @param raw - HTML タグのソース
 * @returns 行マーカーの要素なら true
 */
export function IsTableRowMarkerTag(raw: string): boolean {
	return FindTableRowMarker(raw) !== null;
}

/**
 * 表の 1 行の構文木から、行マーカーに対応する CSS クラスを集める
 * インラインコードの中は HTML タグとして解析されないため、コードに書いた例はマーカーにならない。閉じタグだけでは数えない
 * @param state - エディタ状態。タグのソースを読む
 * @param rowNode - TableRow ノード
 * @returns 行に付ける CSS クラス。TABLE_ROW_MARKERS の順で重複は無い。マーカーが無いときは空配列
 */
export function CollectTableRowHighlightClasses(state: EditorState, rowNode: SyntaxNode): string[] {
	// 行に書かれた行マーカーのクラス。重複は Set で除く
	const FOUND = new Set<string>();
	rowNode.cursor().iterate((ref: SyntaxNodeRef) => {
		// HTML タグ以外は行マーカーにならない
		if (ref.name !== 'HTMLTag') {
			return;
		}

		// 一致した行マーカー。行マーカーでなければ null
		const RESULT = FindTableRowMarker(state.doc.sliceString(ref.from, ref.to));
		// 開始タグか自己閉じタグの行マーカーだけ、行のクラスにする
		if (RESULT && !RESULT.isClose) {
			FOUND.add(RESULT.marker.className);
		}
	});

	return TABLE_ROW_HIGHLIGHT_CLASSES.filter((className) => FOUND.has(className));
}

// ==============================================
// 表示している行への反映
// ==============================================

/**
 * 表示している行（tr）の行マーカーのクラスを、渡したクラスに付け直す
 * 行マーカー以外のクラスは変えない
 * @param row - 表示している行
 * @param classes - 付けるクラス。空配列なら行マーカーのクラスを外すだけ
 */
export function ApplyTableRowHighlightClasses(row: Element, classes: readonly string[]): void {
	row.classList.remove(...TABLE_ROW_HIGHLIGHT_CLASSES);
	// 付けるクラスがあるときだけ足す
	if (classes.length > 0) {
		row.classList.add(...classes);
	}
}

/**
 * セルを含む本体行（tr）の行マーカーのクラスを、文書から取り直した表データに合わせる
 * 表の DOM を作り直さずにセルだけ更新するときに、セルごとに呼ぶ。同じ行のセルで何度呼んでも結果は同じ
 * @param cell - 表示しているセル。親が無いときは何もしない
 * @param row - セルの行番号。見出しは 0 で、見出しには付けない
 * @param rowHighlightClasses - 本体行ごとの行マーカーのクラス。TableData.rowHighlightClasses
 */
export function SyncTableRowHighlightForCell(cell: HTMLElement, row: number, rowHighlightClasses: readonly (readonly string[])[]): void {
	// セルを含む行。DOM に付いていないセルは null
	const ROW_ELEMENT = cell.parentElement;
	// 本体行で、行の要素があるときだけ付け直す。どちらか一方でも欠けると何もしない
	if (row > 0 && ROW_ELEMENT) {
		ApplyTableRowHighlightClasses(ROW_ELEMENT, rowHighlightClasses[row - 1] ?? []);
	}
}
