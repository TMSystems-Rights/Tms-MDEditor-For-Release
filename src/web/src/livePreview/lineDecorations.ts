/**
 * 見出し、コード、引用、リスト、水平線、コールアウトの行装飾を集める
 * 折りたたみ状態は calloutFold から読み、このファイルは装飾配列を返すだけである
 * @file
 */
import { Decoration } from '@codemirror/view';
import { syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { IsTaskMarkerChecked } from '../editor/checkboxToggle';
import { FoldDefaultFromMark, NormalizeCalloutType, type CalloutInfo } from '../editor/markdownSyntax';
import { CALLOUT_FOLD_FIELD, IsCalloutCollapsed } from './calloutFold';
import { PushCalloutCollapseReplace, PushCalloutFoldWidget, PushCalloutTypeLabel } from './calloutFoldWidget';
import { CollectSourceLineNumbers, IsPreviewLineNumber, SelectionTouchesListMarker } from './cursorLine';
import { PushCheckboxReplace } from './checkboxWidget';
import { ParseFencedCodeHeader, PushFencedCodeHeaderLabel } from './fencedCodeHeaderLabel';
import { PushHiddenReplace } from './hiddenContent';
import { PushBulletMarkerReplace, PushOrderedListLabelReplace } from './listMarkers';
import { FindWidestOrderedListLabel, FormatOrderedListItemLabel, ReadListNumbering } from './orderedListLabels';
import type { DecorationEntry } from './inlineDecorations';
import { ExtractFencedCodeInfo, IsMermaidFencedCode } from './mermaidWidget';

// ----------------------------------------------
// 見出し
// ----------------------------------------------
/** ATX 見出しノード名から行クラスへの対応。実行中は変えない */
const ATX_HEADING_CLASSES: Record<string, string> = {
	// レベル 1 の行クラス
	ATXHeading1: 'cm-md-h1',
	// レベル 2 の行クラス
	ATXHeading2: 'cm-md-h2',
	// レベル 3 の行クラス
	ATXHeading3: 'cm-md-h3',
	// レベル 4 の行クラス
	ATXHeading4: 'cm-md-h4',
	// レベル 5 の行クラス
	ATXHeading5: 'cm-md-h5',
	// レベル 6 の行クラス
	ATXHeading6: 'cm-md-h6'
};

/** Setext 見出しノード名から行クラスへの対応。実行中は変えない */
const SETEXT_HEADING_CLASSES: Record<string, string> = {
	// 下線 `=` の行クラス
	SetextHeading1: 'cm-md-h1',
	// 下線 `-` の行クラス
	SetextHeading2: 'cm-md-h2'
};

/**
 * プレビュー行のみ非表示 replace を追加する
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param from - 開始位置
 * @param to - 終了位置
 * @param sourceLineNumbers - ソース行集合
 */
function PushHiddenMarkIfPreview(state: EditorState, entries: DecorationEntry[], from: number, to: number, sourceLineNumbers: Set<number>): void {
	// 隠す開始が属する行番号。プレビュー行だけ replace する
	const LINE_NUMBER = state.doc.lineAt(from).number;
	// 範囲が空、またはソース行のときは隠さない。どちらか一方でも return
	if (from >= to || !IsPreviewLineNumber(LINE_NUMBER, sourceLineNumbers)) {
		return;
	}

	PushHiddenReplace(entries, from, to);
}

/**
 * 行 Decoration エントリを追加する（プレビュー行限定）
 * @param entries - エントリ配列
 * @param state - エディタ状態
 * @param lineNumber - 行番号
 * @param className - CSS クラス
 * @param sourceLineNumbers - ソース行集合
 * @param attributes - 行属性。省略可
 */
function PushLineClass(entries: DecorationEntry[], state: EditorState, lineNumber: number, className: string, sourceLineNumbers: Set<number>, attributes?: Record<string, string>): void {
	// ソース行では行クラスを付けない
	if (!IsPreviewLineNumber(lineNumber, sourceLineNumbers)) {
		return;
	}

	PushLineClassAlways(entries, state, lineNumber, className, attributes);
}

/**
 * 行 Decoration エントリを追加する（アクティブ行も含む）
 * @param entries - エントリ配列
 * @param state - エディタ状態
 * @param lineNumber - 行番号
 * @param className - CSS クラス
 * @param attributes - 行属性。省略可
 */
function PushLineClassAlways(entries: DecorationEntry[], state: EditorState, lineNumber: number, className: string, attributes?: Record<string, string>): void {
	// クラスを付ける行。行頭がポイント装飾の位置
	const LINE = state.doc.line(lineNumber);
	// 行全体のクラス。属性が無いときは attributes は undefined
	entries.push({
		// 行頭。ポイント装飾なので to と同じ
		from: LINE.from,
		// 行頭。ポイント装飾なので from と同じ
		to: LINE.from,
		// 行クラス。プレビューでもアクティブ行でも付ける
		decoration: Decoration.line({
			// CSS クラス。見出しやコードなど行の種類
			class: className,
			// 追加の行属性。省略時は undefined
			attributes
		})
	});
}

/**
 * ATX 見出しの装飾を追加する
 * 行スタイルはアクティブ行でも維持し、`#` + 空白だけプレビュー時に隠す（ソース位置 (a) を不変に保つ）
 * @param node - 見出しノード
 * @param className - CSS クラス
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 */
function DecorateAtxHeading(node: SyntaxNode, className: string, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>): void {
	// 見出しの行番号。行クラスはアクティブ行でも残す
	const LINE_NUMBER = state.doc.lineAt(node.from).number;
	PushLineClassAlways(entries, state, LINE_NUMBER, className);

	// ソース行では `#` を隠さず、行クラスだけ残す
	if (!IsPreviewLineNumber(LINE_NUMBER, sourceLineNumbers)) {
		return;
	}

	node.cursor().iterate((child) => {
		// HeaderMark 以外の子は隠さない
		if (child.name !== 'HeaderMark') {
			return;
		}

		// Obsidian 同様 `#`（群）+ 直後の空白 1 つを隠す
		// 隠す終端。直後が空白なら 1 文字伸ばす
		let hideTo = child.to;
		// マーカー直後の 1 文字。行末なら空文字
		const NEXT = state.doc.sliceString(child.to, Math.min(child.to + 1, state.doc.line(LINE_NUMBER).to));
		// 半角空白かタブのときだけ、その 1 文字も隠す
		if (NEXT === ' ' || NEXT === '\t') {
			hideTo = child.to + 1;
		}

		PushHiddenMarkIfPreview(state, entries, child.from, hideTo, sourceLineNumbers);
	});
}

/**
 * Setext 見出しの装飾を追加する
 * @param node - 見出しノード
 * @param className - CSS クラス
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 */
function DecorateSetextHeading(node: SyntaxNode, className: string, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>): void {
	// 見出し本文の開始行
	const START_LINE = state.doc.lineAt(node.from).number;
	// 下線がある終了行
	const END_LINE   = state.doc.lineAt(node.to).number;
	// 下線行。単独ハイフンは見出しにしない
	const UNDERLINE  = state.doc.line(END_LINE);

	/*
	 * `aaa` の直後へ箇条書き入力を始めた時点の `-` / `- ` は、
	 * Markdown パーサ上は SetextHeading2 と解釈されることがある
	 * ただし編集途中の単独ハイフンを見出しとして装飾すると、前行が h2
	 * へ伸縮し、続く本文入力・Backspace 時にキャレット座標が揺れる
	 * 2 個以上の `-` は通常どおり Setext 見出しとして扱う
	 */
	// 空白だけの単独ハイフンは、編集途中の箇条書きとして見出し装飾を止める
	if (/^\s*-\s*$/.test(UNDERLINE.text)) {
		PushLineClassAlways(entries, state, START_LINE, 'cm-md-pending-list-source');
		return;
	}

	for (let lineNumber = START_LINE; lineNumber <= END_LINE; lineNumber += 1) {
		// いま見ている行。下線行は本文と分けて隠す
		const LINE = state.doc.line(lineNumber);
		// 本文の開始行だけ見出しクラスを付け、下線は隠す側へ回す
		if (lineNumber === START_LINE) {
			PushLineClassAlways(entries, state, lineNumber, className);
			continue;
		}

		// ソース行の下線は隠さない
		if (!IsPreviewLineNumber(lineNumber, sourceLineNumbers)) {
			continue;
		}

		PushHiddenMarkIfPreview(state, entries, LINE.from, LINE.to, sourceLineNumbers);
	}
}

/**
 * Blockquote 内のコールアウト情報を取得する
 * @param state - エディタ状態
 * @param node - Blockquote ノード
 * @returns Blockquote 内のコールアウト情報。無ければ null
 */
export function FindCalloutInfo(state: EditorState, node: SyntaxNode): CalloutInfo | null {
	// 最初に見つかったコールアウト。無ければ null のまま
	let found: CalloutInfo | null = null;

	node.cursor().iterate((child) => {
		// CalloutMark でない、または既に見つかっている子は見ない。どちらか一方でも return
		if (child.name !== 'CalloutMark' || found) {
			return;
		}

		// 種別の原文。ノードが無ければ空のまま、後で記法全体から取る
		let typeText = '';
		// 折りたたみ記号。`+` か `-`。無ければ undefined
		let foldMark: string | undefined;
		child.node.cursor().iterate((inner) => {
			// 種別ノードだけ原文を取る
			if (inner.name === 'CalloutType') {
				typeText = state.doc.sliceString(inner.from, inner.to);
			}

			// 折りたたみ記号ノードだけ `+` か `-` を取る
			if (inner.name === 'CalloutFoldMark') {
				foldMark = state.doc.sliceString(inner.from, inner.to);
			}
		});

		// 種別ノードが空のときだけ、記法全体の正規表現で補う
		if (!typeText) {
			// `[!type]` を含むマーカー原文
			const RAW   = state.doc.sliceString(child.from, child.to);
			// 種別と任意の折りたたみ記号。合わなければ null
			const MATCH = /^\[!([A-Za-z][\w-]*)\]([+-])?/.exec(RAW);
			// 種別。正規表現が外れたときは note
			typeText    = MATCH?.[1] ?? 'note';
			// 折りたたみ記号。無ければ undefined
			foldMark    = MATCH?.[2];
		}

		// この引用のコールアウト。最初の 1 件で走査を止める
		found = {
			// 正規化した種別。空にはしない
			type: NormalizeCalloutType(typeText),
			// マーカーの開始
			markFrom: child.from,
			// マーカーの終端
			markTo: child.to,
			// 記法上の初期折りたたみ。記号が無ければ none
			foldDefault: FoldDefaultFromMark(foldMark),
			// 引用ブロックの開始。上書きのキー
			calloutFrom: node.from
		};
		return false;
	});

	return found;
}

/**
 * 指定範囲を本文内に含むコールアウト情報を取得する
 * @param state - エディタ状態
 * @param from - 範囲開始位置
 * @param to - 範囲終了位置
 * @returns コールアウト情報
 */
export function FindCalloutContainingRange(state: EditorState, from: number, to: number): CalloutInfo | null {
	// いちばん内側のコールアウト。無ければ null
	let found: CalloutInfo | null = null;

	// 採用した引用の長さ。より短い引用で上書きする
	let foundLength = Number.MAX_SAFE_INTEGER;

	// 文書内に収めた検索位置
	const POSITION = Math.min(Math.max(from, 0), state.doc.length);

	syntaxTree(state).iterate({
		/**
		 * Blockquote ノードから指定範囲を含むコールアウトを探す
		 * @param ref - ノード参照
		 */
		enter(ref) {
			// 引用でない、位置より後ろから始まる、または位置より前で終わるノードは見ない
			if (ref.name !== 'Blockquote' || ref.from > POSITION || ref.to < POSITION) {
				return;
			}

			// この引用のコールアウト。無ければ null
			const CALLOUT = FindCalloutInfo(state, ref.node);
			// コールアウトでない引用は候補にしない
			if (!CALLOUT) {
				return;
			}

			// タイトル行。本文がこの行までに収まる範囲は対象外
			const TITLE_LINE = state.doc.lineAt(CALLOUT.calloutFrom);
			// 範囲がタイトル行で終わるときは、本文を含むコールアウトにしない
			if (to <= TITLE_LINE.to) {
				return;
			}

			// 引用の長さ。短い方を内側とみなす
			const LENGTH = ref.to - ref.from;
			// これまでより短い引用だけ採用する
			if (LENGTH < foundLength) {
				found       = CALLOUT;
				foundLength = LENGTH;
			}
		}
	});

	return found;
}

/**
 * 指定範囲を含む折りたたみ中コールアウト情報を取得する
 * @param state - エディタ状態
 * @param from - 範囲開始位置
 * @param to - 範囲終了位置
 * @returns 折りたたみ中コールアウト情報
 */
export function FindCollapsedCalloutContainingRange(state: EditorState, from: number, to: number): CalloutInfo | null {
	// 範囲を含むコールアウト。無ければ null
	const CALLOUT = FindCalloutContainingRange(state, from, to);
	// コールアウトが無ければ折りたたみ中にもしない
	if (!CALLOUT) {
		return null;
	}

	// 開始位置から折りたたみ上書き。フィールドが無ければ空
	const OVERRIDES = state.field(CALLOUT_FOLD_FIELD, false) ?? new Map<number, boolean>();
	return IsCalloutCollapsed(OVERRIDES, CALLOUT.calloutFrom, CALLOUT.foldDefault) ? CALLOUT : null;
}

/**
 * 閉じフェンスの行番号を返す
 * 開始行より後ろにある CodeMark を閉じフェンスとみなす。文書末まで閉じていないフェンスは null
 * @param node - FencedCode ノード
 * @param state - エディタ状態
 * @param startLine - 開始フェンスの行番号
 * @returns 閉じフェンスの行番号。閉じていなければ null
 */
function FindClosingFenceLine(node: SyntaxNode, state: EditorState, startLine: number): number | null {
	for (let child = node.lastChild; child; child = child.prevSibling) {
		// フェンス記号以外の子（本文、言語名、引用符）は閉じフェンスではない
		if (child.name !== 'CodeMark') {
			continue;
		}

		// 最後のフェンス記号が属する行。開始行と同じなら閉じていない
		const LINE_NUMBER = state.doc.lineAt(child.from).number;
		return LINE_NUMBER > startLine ? LINE_NUMBER : null;
	}

	return null;
}

/**
 * Fence コードブロックの装飾を追加する
 * 行スタイル（等幅フォント等）はアクティブ行でも維持し、CodeMark / CodeInfo だけプレビュー時に隠す
 * 開始フェンス行と閉じフェンス行には、角丸と濃い背景用のクラスを足す。言語名とタイトルのラベルはプレビュー時だけ出す
 * @param node - FencedCode ノード
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 */
function DecorateFencedCode(node: SyntaxNode, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>): void {
	// Mermaid は blockWidgets 側の置換ウィジェットで描画する
	// Mermaid は別ウィジェットが描くので、コード行クラスもフェンス隠しもしない
	if (IsMermaidFencedCode(state, node)) {
		return;
	}

	// 開始フェンスの行番号
	const START_LINE   = state.doc.lineAt(node.from).number;
	// 終了位置の直前が属する行。空ノードは開始行と同じ
	const END_LINE     = state.doc.lineAt(Math.max(node.from, node.to - 1)).number;
	// 閉じフェンスの行番号。閉じていないフェンスは null で、最終行に終了の見た目を付けない
	const CLOSING_LINE = FindClosingFenceLine(node, state, START_LINE);
	// 開始フェンスに書いた言語名と `title:` の値。どちらも無ければラベルを出さない
	const HEADER       = ParseFencedCodeHeader(ExtractFencedCodeInfo(state, node));

	for (let lineNumber = START_LINE; lineNumber <= END_LINE; lineNumber += 1) {
		// 開始フェンス行。スニペットが言語別に装飾できるよう、言語名を行属性にも持たせる。言語名が無ければ行属性は付けない
		if (lineNumber === START_LINE) {
			PushLineClassAlways(entries, state, lineNumber, 'cm-md-fenced-code cm-md-fenced-code-start', HEADER.language === '' ? undefined : { 'data-code-lang': HEADER.language });
			continue;
		}

		// 閉じフェンス行。閉じていないフェンスでは一致しない
		if (lineNumber === CLOSING_LINE) {
			PushLineClassAlways(entries, state, lineNumber, 'cm-md-fenced-code cm-md-fenced-code-end');
			continue;
		}

		PushLineClassAlways(entries, state, lineNumber, 'cm-md-fenced-code');
	}

	// ラベルの挿入位置。隠した情報文字列（CodeInfo）の直後で、無ければ開始フェンス行の末尾
	let labelPos = state.doc.line(START_LINE).to;
	node.cursor().iterate((child) => {
		// 情報文字列の終端をラベルの位置にする。情報文字列そのものは下で隠す
		if (child.name === 'CodeInfo') {
			labelPos = child.to;
		}

		// QuoteMark はコールアウト内コードブロックの行頭 `>`（Obsidian 同様プレビューでは隠す）
		// フェンス記号、言語名、引用符のどれかだけプレビュー時に隠す
		if (child.name === 'CodeMark' || child.name === 'CodeInfo' || child.name === 'QuoteMark') {
			PushHiddenMarkIfPreview(state, entries, child.from, child.to, sourceLineNumbers);
		}
	});

	// 開始フェンス行がプレビューのときだけラベルを出す。ソース行では ``` と情報文字列がそのまま見える
	if (IsPreviewLineNumber(START_LINE, sourceLineNumbers)) {
		PushFencedCodeHeaderLabel(entries, labelPos, HEADER);
	}
}

/**
 * コールアウトタイトル行の `>` / 空白 / `[!type]` を隠し、ウィジェット挿入位置を返す
 * `>[!success]` のように `>` 直後スペース無しでもトグル位置がずれないようにする
 * @param node - Blockquote ノード
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 * @param titleLineNumber - タイトル行番号
 * @param callout - コールアウト情報
 * @returns コールアウトタイトル行の `>` / 空白 / `[!type]` を隠し、ウィジェット挿入位置
 */
function HideCalloutTitleMarkup(node: SyntaxNode, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>, titleLineNumber: number, callout: CalloutInfo): number {
	// タイトル行の `>` の終端。無ければ null
	let quoteMarkEnd: number | null = null;
	node.cursor().iterate((child) => {
		// 引用符以外はタイトル隠しの対象にしない
		if (child.name !== 'QuoteMark') {
			return;
		}

		// タイトル行以外の引用符は本文側で隠す
		if (state.doc.lineAt(child.from).number !== titleLineNumber) {
			return;
		}

		PushHiddenMarkIfPreview(state, entries, child.from, child.to, sourceLineNumbers);
		quoteMarkEnd = Math.max(quoteMarkEnd ?? child.to, child.to);
	});

	// `> [!type]` の空白、および `>[!type]` の隙間を隠す
	// 引用符の終端があり、かつマーカーより前のときだけ隙間を見る。どちらか一方では見ない
	if (quoteMarkEnd !== null && quoteMarkEnd < callout.markFrom) {
		// 引用符とマーカーの間。空白だけなら隠す
		const GAP = state.doc.sliceString(quoteMarkEnd, callout.markFrom);
		// 隙間が空白だけなら、その区間もプレビューで隠す
		if (/^\s*$/.test(GAP)) {
			PushHiddenMarkIfPreview(state, entries, quoteMarkEnd, callout.markFrom, sourceLineNumbers);
		}
	}

	PushHiddenMarkIfPreview(state, entries, callout.markFrom, callout.markTo, sourceLineNumbers);
	// 隠す終端。直後が空白なら 1 文字伸ばす
	let hideThrough = callout.markTo;
	// マーカー直後の 1 文字。無ければ空文字
	const AFTER     = state.doc.sliceString(callout.markTo, callout.markTo + 1);
	// 半角空白かタブのときだけ、その 1 文字も隠す
	if (AFTER === ' ' || AFTER === '\t') {
		hideThrough = callout.markTo + 1;
		PushHiddenMarkIfPreview(state, entries, callout.markTo, hideThrough, sourceLineNumbers);
	}

	return hideThrough;
}

/**
 * 引用ブロックの装飾を追加する（コールアウトを含む）
 * @param node - Blockquote ノード
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 * @param widestLabels - 番号付きリストの開始位置から、兄弟で最も広いラベル。内側のリストの項目で共有する
 */
function DecorateBlockquote(node: SyntaxNode, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>, widestLabels: Map<number, string>): void {
	// 引用の開始行
	const START_LINE = state.doc.lineAt(node.from).number;
	// 引用の終了行。空ノードは開始行と同じ
	const END_LINE   = state.doc.lineAt(Math.max(node.from, node.to - 1)).number;
	// コールアウト情報。通常の引用なら null
	const CALLOUT    = FindCalloutInfo(state, node);
	// 折りたたみ上書き。フィールドが無ければ空
	const OVERRIDES  = state.field(CALLOUT_FOLD_FIELD, false) ?? new Map<number, boolean>();
	// いま折りたたみ中か。コールアウトでなければ false
	const COLLAPSED  = CALLOUT ? IsCalloutCollapsed(OVERRIDES, CALLOUT.calloutFrom, CALLOUT.foldDefault) : false;
	// タイトル行。折りたたみ時の本文置換の開始に使う
	const TITLE_LINE = state.doc.line(START_LINE);

	for (let lineNumber = START_LINE; lineNumber <= END_LINE; lineNumber += 1) {
		// 折りたたみ本文は block replace するため行クラスは付けない
		if (COLLAPSED && lineNumber > START_LINE) {
			// 折りたたみ本文は block replace するため行クラスは付けない
			continue;
		}

		// コールアウトだけ種別とタイトル／本文のクラスを付ける
		if (CALLOUT) {
			// 行クラス。タイトル行と本文行で最後のクラスが変わる
			const CLASSES = ['cm-md-callout', `cm-md-callout-${CALLOUT.type}`, lineNumber === START_LINE ? 'cm-md-callout-title' : 'cm-md-callout-body'];
			// 折りたたみ記号がある種別だけ、開閉できるクラスを足す
			if (CALLOUT.foldDefault !== 'none') {
				CLASSES.push('cm-md-callout-foldable');
			}

			PushLineClass(entries, state, lineNumber, CLASSES.join(' '), sourceLineNumbers);
		} else {
			PushLineClass(entries, state, lineNumber, 'cm-md-blockquote', sourceLineNumbers);
		}
	}

	// 通常の引用は引用符と内側のコードだけ処理して戻る
	if (!CALLOUT) {
		node.cursor().iterate((child) => {
			// 引用符はプレビュー行だけ隠す
			if (child.name === 'QuoteMark') {
				PushHiddenMarkIfPreview(state, entries, child.from, child.to, sourceLineNumbers);
				return;
			}

			// 内側のコードは引用の外と同じフェンス装飾にする。子の再走査は止める
			if (child.name === 'FencedCode') {
				DecorateFencedCode(child.node, state, entries, sourceLineNumbers);
				return false;
			}

			// 内側のリスト項目は引用の外と同じ記号の置き換えにする。入れ子の項目は子として続けて訪れる
			if (child.name === 'ListItem') {
				DecorateListItem(child.node, state, entries, widestLabels);
			}
		});
		return;
	}

	// タイトル行の記法を隠したあとのウィジェット位置
	const HIDE_THROUGH = HideCalloutTitleMarkup(node, state, entries, sourceLineNumbers, START_LINE, CALLOUT);

	// 折りたたみ時はタイトル行の QuoteMark / マーカーだけ処理し、本文は一括で潰す
	// 折りたたみ中はトグルと種別だけ残し、本文は 1 区間で隠す
	if (COLLAPSED) {
		// タイトル行がアクティブでもトグルを残す（ソース表示中でも開閉できるようにする）
		PushCalloutFoldWidget(entries, HIDE_THROUGH, true, CALLOUT.calloutFrom);
		// タイトル行がプレビューのときだけ種別ラベルを出す
		if (IsPreviewLineNumber(START_LINE, sourceLineNumbers)) {
			PushCalloutTypeLabel(entries, HIDE_THROUGH, CALLOUT.type);
		}

		PushCalloutCollapseReplace(entries, TITLE_LINE.to, node.to);
		return;
	}

	node.cursor().iterate((child) => {
		// タイトル行は hideCalloutTitleMarkup 済み。本文行のみ隠す
		if (child.name === 'QuoteMark') {
			// タイトル行は hideCalloutTitleMarkup 済み。本文行のみ隠す
			if (state.doc.lineAt(child.from).number === START_LINE) {
				return;
			}

			PushHiddenMarkIfPreview(state, entries, child.from, child.to, sourceLineNumbers);
			return;
		}

		// 内側のコードは引用の外と同じフェンス装飾にする。子の再走査は止める
		if (child.name === 'FencedCode') {
			DecorateFencedCode(child.node, state, entries, sourceLineNumbers);
			return false;
		}

		// 本文のリスト項目は引用の外と同じ記号の置き換えにする。入れ子の項目は子として続けて訪れる
		if (child.name === 'ListItem') {
			DecorateListItem(child.node, state, entries, widestLabels);
		}
	});

	// 折りたたみ記号がある種別だけ、開いた状態のトグルを出す
	if (CALLOUT.foldDefault !== 'none') {
		PushCalloutFoldWidget(entries, HIDE_THROUGH, false, CALLOUT.calloutFrom);
	}

	// タイトル行がプレビューのときだけ種別ラベルを出す
	if (IsPreviewLineNumber(START_LINE, sourceLineNumbers)) {
		PushCalloutTypeLabel(entries, HIDE_THROUGH, CALLOUT.type);
	}
}

/**
 * 水平線の装飾を追加する
 * @param node - HorizontalRule ノード
 * @param state - エディタ状態
 * @param entries - エントリ配列
 * @param sourceLineNumbers - ソース行集合
 */
function DecorateHorizontalRule(node: SyntaxNode, state: EditorState, entries: DecorationEntry[], sourceLineNumbers: Set<number>): void {
	// 水平線の行番号
	const LINE_NUMBER = state.doc.lineAt(node.from).number;
	// ソース行では水平線のクラスも隠しもしない
	if (!IsPreviewLineNumber(LINE_NUMBER, sourceLineNumbers)) {
		return;
	}

	PushLineClass(entries, state, LINE_NUMBER, 'cm-md-hr', sourceLineNumbers);
	PushHiddenMarkIfPreview(state, entries, node.from, node.to, sourceLineNumbers);
}

/**
 * リスト項目の記号を置き換える装飾を追加する
 * キャレットか選択が、行頭から記号の終わりまでに触れている項目は、記号をソースのまま残して編集できるようにする
 * それ以外では、箇条書きは `•`、番号付きは採番ルールのラベル、タスクはチェックボックスにする
 * 番号付きのラベルは、兄弟の項目で最も広いラベルの幅にそろえ、本文の開始位置を合わせる
 * インデントなどのレイアウトはソースと同一に保つ。タスク項目は ListMark（`•`）を出さない
 * @param node - ListItem ノード
 * @param state - エディタ状態。採番ルールは Facet から読む
 * @param entries - エントリ配列
 * @param widestLabels - 番号付きリストの開始位置から、兄弟で最も広いラベル。無いリストはこの関数が求めて足す
 */
function DecorateListItem(node: SyntaxNode, state: EditorState, entries: DecorationEntry[], widestLabels: Map<number, string>): void {
	// 親が番号付きリストなら true。箇条書きは false
	const IS_ORDERED                = node.parent?.name === 'OrderedList';
	// マーカーの開始。無ければ null
	let listMarkFrom: number | null = null;
	// マーカーの終端。無ければ null
	let listMarkTo: number | null   = null;
	// タスク記法の開始。無ければ null
	let taskFrom: number | null     = null;
	// タスク記法の終端。無ければ null
	let taskTo: number | null       = null;
	// チェック済みなら true。タスクでなければ false のまま
	let taskChecked                 = false;

	node.cursor().iterate((child) => {
		// この項目直下のタスク記法だけ位置と状態を覚える
		if (child.name === 'TaskMarker' && child.node.parent?.parent === node) {
			// タスク記法の原文。チェック判定に使う
			const TEXT  = state.doc.sliceString(child.from, child.to);
			taskFrom    = child.from;
			taskTo      = child.to;
			taskChecked = IsTaskMarkerChecked(TEXT);
			return;
		}

		// この項目直下のリスト記号だけ位置を覚える
		if (child.name === 'ListMark' && child.node.parent === node) {
			listMarkFrom = child.from;
			listMarkTo   = child.to;
		}
	});

	// マーカーの開始か終端が無い項目は置き換えない。どちらか一方でも return
	if (listMarkFrom === null || listMarkTo === null) {
		return;
	}

	// タスク記法を持つ項目か。開始と終端の両方が揃ったときだけ true
	const IS_TASK   = taskFrom !== null && taskTo !== null;
	// マーカーがある行の行頭。引用の中では `>` の前から数える
	const LINE_FROM = state.doc.lineAt(listMarkFrom).from;
	// ソースの記号を見せる範囲の終わり。タスクはチェックボックスの後ろまで、それ以外は記号の直後
	const REVEAL_TO = IS_TASK && taskTo !== null ? taskTo : listMarkTo;
	// キャレットか選択が記号に触れている。数字や `- [ ]` を直接編集できるよう、ソースのまま残す
	if (SelectionTouchesListMarker(state, LINE_FROM, REVEAL_TO)) {
		return;
	}

	// タスク行: `- [ ]` の ListMark〜TaskMarker 直前を隠し、チェックボックスのみ残す
	// タスク記法の開始と終端が揃った行だけ、記号を隠してチェックボックスにする。どちらか一方でも null なら入らない
	if (taskFrom !== null && taskTo !== null) {
		PushHiddenReplace(entries, listMarkFrom, taskFrom);
		PushCheckboxReplace(entries, taskFrom, taskTo, taskChecked);
		return;
	}

	// 番号付きは採番ルールのラベルへ、箇条書きは記号ウィジェットへ渡す
	// 番号付きは、ソースと同じ表記になる項目もウィジェットにする。兄弟とラベルの幅をそろえるため
	if (IS_ORDERED && node.parent) {
		// 階層ごとの採番ルール
		const NUMBERING = ReadListNumbering(state);
		// 階層の採番ルールで作ったラベル。ルールで表せないときはソースの記号のまま
		const LABEL     = FormatOrderedListItemLabel(state.doc, node, NUMBERING) ?? state.doc.sliceString(listMarkFrom, listMarkTo);
		// 兄弟で最も広いラベル。同じリストの 2 項目目以降は、最初に求めた値を使う
		let widest      = widestLabels.get(node.parent.from);
		// このリストでまだ求めていないときだけ、全項目のラベルを比べる
		if (widest === undefined) {
			widest = FindWidestOrderedListLabel(state.doc, node.parent, NUMBERING);
			widestLabels.set(node.parent.from, widest);
		}

		PushOrderedListLabelReplace(entries, listMarkFrom, listMarkTo, LABEL, widest);
		return;
	}

	PushBulletMarkerReplace(entries, listMarkFrom, listMarkTo);
}

// ----------------------------------------------
// 行装飾の収集
// ----------------------------------------------
/**
 * ライブプレビュー行の行装飾エントリを収集する
 * @param state - エディタ状態
 * @param sourceLineNumbers - ソース行集合。省略可
 * @returns 集めたライブプレビュー行の行装飾エントリ。該当が無ければ空
 */
export function CollectLineDecorationEntries(state: EditorState, sourceLineNumbers: Set<number> = CollectSourceLineNumbers(state)): DecorationEntry[] {
	// 集めた行装飾。該当が無ければ空のまま返す
	const ENTRIES: DecorationEntry[]         = [];
	// 番号付きリストの開始位置から、兄弟で最も広いラベル。1 回の収集のあいだだけ使い、リストごとに 1 度だけ求める
	const WIDEST_LABELS: Map<number, string> = new Map();

	syntaxTree(state).iterate({
		/**
		 * 構文木を走査して行装飾エントリを収集する
		 * @param ref - ノード参照
		 * @returns 子の走査を止めるとき false。続けるときは値を返さない
		 */
		enter(ref) {
			switch (ref.name) {
				// ATX 見出し。対応するクラスが無い名前は装飾しない
				case 'ATXHeading1':
				// 見出し 2。上の見出しとまとめて扱う（falls through）
				case 'ATXHeading2':
				// 見出し 3。上の見出しとまとめて扱う（falls through）
				case 'ATXHeading3':
				// 見出し 4。上の見出しとまとめて扱う（falls through）
				case 'ATXHeading4':
				// 見出し 5。上の見出しとまとめて扱う（falls through）
				case 'ATXHeading5':
				// 見出し 6。上の見出しとまとめて扱う（falls through）
				case 'ATXHeading6': {
					// 見出しレベルの行クラス。表に無ければ undefined
					const CLASS_NAME = ATX_HEADING_CLASSES[ref.name];
					// クラスがある見出しだけ `#` 隠しまで進める
					if (CLASS_NAME) {
						DecorateAtxHeading(ref.node, CLASS_NAME, state, ENTRIES, sourceLineNumbers);
					}

					return false;
				}
				// Setext 見出し。対応するクラスが無い名前は装飾しない
				case 'SetextHeading1':
				// 下線の見出し 2。上の見出しとまとめて扱う（falls through）
				case 'SetextHeading2': {
					// 見出しレベルの行クラス。表に無ければ undefined
					const CLASS_NAME = SETEXT_HEADING_CLASSES[ref.name];
					// クラスがある見出しだけ下線の扱いまで進める
					if (CLASS_NAME) {
						DecorateSetextHeading(ref.node, CLASS_NAME, state, ENTRIES, sourceLineNumbers);
					}

					return false;
				}
				// 引用とコールアウト。内側は decorateBlockquote が処理するので子は見ない
				case 'Blockquote':
					DecorateBlockquote(ref.node, state, ENTRIES, sourceLineNumbers, WIDEST_LABELS);
					return false;
				// フェンスコード。引用の内側は引用側が処理する
				case 'FencedCode':
					DecorateFencedCode(ref.node, state, ENTRIES, sourceLineNumbers);
					return false;
				// 水平線。プレビュー行だけ隠す
				case 'HorizontalRule':
					DecorateHorizontalRule(ref.node, state, ENTRIES, sourceLineNumbers);
					return false;
				// リスト項目。子のマーカーは decorateListItem が見る。記号の表示はキャレット位置で決めるため、ソース行集合は渡さない
				case 'ListItem':
					DecorateListItem(ref.node, state, ENTRIES, WIDEST_LABELS);
					return;
				default:
					return;
			}
		}
	});

	return ENTRIES;
}
