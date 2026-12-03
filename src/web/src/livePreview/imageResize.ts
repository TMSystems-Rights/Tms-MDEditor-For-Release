/**
 * 画像ウィジェットの幅を、対応する WikiEmbed または Image 記法へ書き戻す
 * 表示用の DOM は持たず、渡された EditorView の文書だけを更新する
 * @file
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { SyntaxNode } from '@lezer/common';
import { FormatMarkdownImage, FormatWikiEmbed, SplitImageAlt, SplitWikiEmbedTarget } from './imageSize';

/** 幅を書き戻す画像記法の種類。Wiki 埋め込みと標準画像を区別する */
export type ImageMarkupKind = 'WikiEmbed' | 'Image';

/** 文書上の画像記法の範囲。幅の置換はこの区間だけを変える */
export type ImageMarkupRange = {
	/** 記法の開始位置 */
	from: number;
	/** 記法の終端 */
	to: number;
	/** WikiEmbed か Image */
	kind: ImageMarkupKind;
};

/**
 * 指定位置の画像記法へ表示幅を書き戻す
 * @param view - エディタ
 * @param pos - 画像ウィジェット位置
 * @param width - 幅（px）
 * @param end - 記法の終了位置。省略可
 * @returns 更新したか
 */
export function ApplyImageDisplayWidth(view: EditorView, pos: number, width: number, end?: number): boolean {
	// 下限 24px へ丸めた幅。0 や負はここに来ない
	const ROUNDED = Math.max(24, Math.round(width));
	ensureSyntaxTree(view.state, view.state.doc.length, 200);
	// 位置にある画像記法。無ければ null
	const MARKUP = FindImageMarkupAt(view.state, pos, end);
	// 記法が無い位置は書き戻さない
	if (!MARKUP) {
		return false;
	}

	// 記法の原文。組み立て結果と同じなら dispatch しない
	const TEXT         = view.state.sliceDoc(MARKUP.from, MARKUP.to);
	// 表の中なら true。セルの `|` を割らない区切りにする
	const ESCAPE_PIPE  = IsInsideTable(view.state, MARKUP.from);
	// 記法組み立てへ渡す区切り。表セルだけ `\|` にする
	const SIZE_OPTIONS = { escapePipe: ESCAPE_PIPE };
	// 幅を入れた記法。Wiki と標準画像のどちらでも、組み立て前は空文字
	let insert         = '';
	// Wiki 埋め込みだけ両端の括弧を確認する。標準画像は別の形
	if (MARKUP.kind === 'WikiEmbed') {
		// 先頭が `![[` でなく、または末尾が `]]` でないときは書き戻さない。どちらか一方でも false
		if (!TEXT.startsWith('![[') || !TEXT.endsWith(']]')) {
			return false;
		}

		// サイズを除いた埋め込みパス
		const { path: PATH } = SplitWikiEmbedTarget(TEXT.slice(3, -2));
		insert               = FormatWikiEmbed(PATH, ROUNDED, SIZE_OPTIONS);
	} else {
		// `](` の位置。標準画像の形でなければ -1
		const CLOSE_ALT = TEXT.indexOf('](');
		// 先頭、区切り、末尾のどれかが欠けると標準画像にしない。どれか一つが欠けても false
		if (!TEXT.startsWith('![') || CLOSE_ALT < 0 || !TEXT.endsWith(')')) {
			return false;
		}

		// alt 全体。サイズ指定を含むことがある
		const ALT           = TEXT.slice(2, CLOSE_ALT);
		// 画像の URL またはパス
		const IMAGE_URL     = TEXT.slice(CLOSE_ALT + 2, -1);
		// サイズを除いた alt。空でもよい
		const { alt: NAME } = SplitImageAlt(ALT);
		insert              = FormatMarkdownImage(NAME, IMAGE_URL, ROUNDED, SIZE_OPTIONS);
	}

	// 組み立て結果が原文と同じなら文書を変えない
	if (insert === TEXT) {
		return false;
	}

	// 記法の区間だけを幅付きへ置き換える
	view.dispatch({
		// 置き換える区間と、幅を入れた記法
		changes: {
			// 記法の開始
			from: MARKUP.from,
			// 記法の終端
			to: MARKUP.to,
			// 幅を入れた記法
			insert
		},
		// この更新の由来。画像幅の書き戻し
		userEvent: 'input.imageResize'
	});
	return true;
}

/**
 * 行テキストだけを見て画像幅を書き戻す
 * 表の構文木が未完成でも、セルの `|` を増やさずに `\|幅` を残せる
 * @param view - エディタ
 * @param pos - 画像位置
 * @param width - 幅（px）
 * @returns 更新したか
 */
export function ApplyImageWidthOnDocumentLine(view: EditorView, pos: number, width: number): boolean {
	// 文書内に収めた位置
	const CLAMPED = Math.max(0, Math.min(pos, view.state.doc.length));
	// 位置が属する行。表の未完成行でもこのテキストを見る
	const LINE    = view.state.doc.lineAt(CLAMPED);
	// 行内の先頭画像へ幅を入れた行。画像が無ければ null
	const INSERT  = ReplaceImageWidthInCellText(LINE.text, width, /^\s*\|/.test(LINE.text));
	// 画像が無い、または幅が同じ行は書き戻さない。どちらか一方でも false
	if (INSERT === null || INSERT === LINE.text) {
		return false;
	}

	// 行全体を、幅を入れたテキストへ置き換える
	view.dispatch({
		// 行の区間と、幅を入れた行
		changes: {
			// 行の開始
			from: LINE.from,
			// 行の終端
			to: LINE.to,
			// 幅を入れた行
			insert: INSERT
		},
		// この更新の由来。画像幅の書き戻し
		userEvent: 'input.imageResize'
	});
	return true;
}

/**
 * パスを比較用に正規化する
 * @param path - 画像パス
 * @returns パスを比較用に正規化する
 */
export function NormalizeImagePathKey(path: string): string {
	return path.trim().replaceAll('/', '\\').toLowerCase();
}

/**
 * 文書内の画像パスを探して幅を書き戻す
 * 表セルでは列が割れないよう `\|幅` にする
 * @param view - エディタ
 * @param path - 画像パス
 * @param width - 幅（px）
 * @param hintPos - 優先する文書位置。省略可
 * @returns 更新したか
 */
export function ApplyImageWidthByPath(view: EditorView, path: string, width: number, hintPos?: number): boolean {
	// 前後空白を除いたパス。空なら探さない
	const PATH_KEY = path.trim();
	// パスが空の画像は文書内を探さない
	if (!PATH_KEY) {
		return false;
	}

	// 下限 24px へ丸めた幅
	const ROUNDED                                   = Math.max(24, Math.round(width));
	// 比較用に揃えたパス。区切りと大文字は無視する
	const WANTED                                    = NormalizeImagePathKey(PATH_KEY);
	// 文書全文。Wiki 埋め込みを順に見る
	const DOC                                       = view.state.doc.toString();
	// `![[...]]` を探す正規表現。改行をまたいでよい
	const WIKI                                      = /!\[\[([\s\S]*?)\]\]/g;
	// 最初の一致。無ければ null
	let match                                       = WIKI.exec(DOC);
	// 書き戻す区間。ヒント位置を含むものを優先し、無ければ最初の一致
	let chosen: { from: number; to: number } | null = null;
	while (match) {
		// サイズを除いた埋め込みパス
		const { path: EMBED_PATH } = SplitWikiEmbedTarget(match[1] ?? '');
		// パスが違う埋め込みは次へ進む
		if (NormalizeImagePathKey(EMBED_PATH) !== WANTED) {
			match = WIKI.exec(DOC);
			continue;
		}

		// 記法の開始
		const FROM          = match.index;
		// 記法の終端
		const TO            = FROM + match[0].length;
		// ヒント位置がこの記法に入るか。ヒントが無ければ false
		const CONTAINS_HINT = hintPos !== undefined && Number.isFinite(hintPos) && hintPos >= FROM && hintPos <= TO;
		// ヒントを含む記法は、それだけで書き戻し先に決める
		if (CONTAINS_HINT) {
			// ヒントを含む記法の区間
			chosen = {
				// 記法の開始
				from: FROM,
				// 記法の終端
				to: TO
			};
			break;
		}

		// まだ候補が無いときだけ、最初の一致を控える
		if (!chosen) {
			// 最初にパスが一致した記法
			chosen = {
				// 記法の開始
				from: FROM,
				// 記法の終端
				to: TO
			};
		}

		match = WIKI.exec(DOC);
	}

	// 同じパスの埋め込みが無いときは書き戻さない
	if (!chosen) {
		return false;
	}

	// 選んだ記法の原文
	const TEXT        = DOC.slice(chosen.from, chosen.to);
	// 記法が属する行。行頭の `|` で表セルかを見る
	const LINE        = view.state.doc.lineAt(chosen.from);
	// 行頭が `|` なら表セル。区切りを `\|` にする
	const ESCAPE_PIPE = /^\s*\|/.test(LINE.text);
	// 先頭か末尾が Wiki 埋め込みでない原文は書き戻さない。どちらか一方でも false
	if (!TEXT.startsWith('![[') || !TEXT.endsWith(']]')) {
		return false;
	}

	// サイズを除いたパス
	const { path: EMBED_PATH } = SplitWikiEmbedTarget(TEXT.slice(3, -2));
	// 幅を入れた埋め込み
	const INSERT               = FormatWikiEmbed(EMBED_PATH, ROUNDED, { escapePipe: ESCAPE_PIPE });
	// 組み立て結果が原文と同じなら文書を変えない
	if (INSERT === TEXT) {
		return false;
	}

	// 選んだ記法だけを幅付きへ置き換える
	view.dispatch({
		// 記法の区間と、幅を入れた埋め込み
		changes: {
			// 記法の開始
			from: chosen.from,
			// 記法の終端
			to: chosen.to,
			// 幅を入れた埋め込み
			insert: INSERT
		},
		// この更新の由来。画像幅の書き戻し
		userEvent: 'input.imageResize'
	});
	return true;
}

/**
 * 文書位置にある画像記法の範囲を返す
 * @param state - 状態
 * @param pos - 開始位置
 * @param end - 終了位置。省略可
 * @returns 文書位置にある画像記法の範囲
 */
export function FindImageMarkupAt(state: EditorState, pos: number, end?: number): ImageMarkupRange | null {
	// 文書内に収めた開始位置
	const FROM = Math.max(0, Math.min(pos, state.doc.length));
	// 終了位置が開始より後ろの有限値のときだけ、その区間を先に見る。どれか一つが欠けても木を見る
	if (end !== undefined && Number.isFinite(end) && end > FROM) {
		// 区間の記法種別。画像でなければ null
		const EXACT = ClassifyImageMarkup(state.sliceDoc(FROM, Math.min(end, state.doc.length)));
		// 区間そのものが画像記法なら、その範囲を返す
		if (EXACT) {
			// 渡された区間の画像記法
			return {
				// 収めた開始位置
				from: FROM,
				// 文書内に収めた終了位置
				to: Math.min(end, state.doc.length),
				// WikiEmbed か Image
				kind: EXACT
			};
		}
	}

	// 構文木で見つかった画像。無ければ null
	const FROM_TREE = FindImageMarkupInTree(state, FROM);
	// 木で見つかったときは行スキャンをしない
	if (FROM_TREE) {
		return FROM_TREE;
	}

	return ScanImageMarkupOnLine(state, FROM);
}

/**
 * 記法文字列の種別を返す
 * @param text - 記法
 * @returns 記法文字列の種別
 */
function ClassifyImageMarkup(text: string): ImageMarkupKind | null {
	// 両端が Wiki 括弧で、中身があるときだけ埋め込みにする。どれか一つが欠けても次へ進む
	if (text.startsWith('![[') && text.endsWith(']]') && text.length > 5) {
		return 'WikiEmbed';
	}

	// `](` の位置。標準画像の形でなければ -1
	const CLOSE_ALT = text.indexOf('](');
	// 先頭、区切り、末尾が揃ったときだけ標準画像にする。どれか一つが欠けても null
	if (text.startsWith('![') && CLOSE_ALT >= 0 && text.endsWith(')')) {
		return 'Image';
	}

	return null;
}

/**
 * 構文木から画像記法を探す
 * @param state - 状態
 * @param pos - 位置
 * @returns 構文木から画像記法。無ければ null
 */
function FindImageMarkupInTree(state: EditorState, pos: number): ImageMarkupRange | null {
	// 位置の内側のノード。画像まで親を辿る
	let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1);
	while (node && node.name !== 'WikiEmbed' && node.name !== 'Image') {
		node = node.parent;
	}

	// 辿り切っても画像ノードでなければ範囲にしない。どちらか一方でも null
	if (!node || (node.name !== 'WikiEmbed' && node.name !== 'Image')) {
		return null;
	}

	// 構文木上の画像記法
	return {
		// 記法の開始
		from: node.from,
		// 記法の終端
		to: node.to,
		// WikiEmbed か Image。ノード名と同じ
		kind: node.name
	};
}

/**
 * 行内の `![[ ]]` / `![]()` を探す
 * @param state - 状態
 * @param pos - 位置
 * @returns 行内の `![[ ]]` / `![]()` 。無ければ null
 */
function ScanImageMarkupOnLine(state: EditorState, pos: number): ImageMarkupRange | null {
	// 位置が属する行
	const LINE = state.doc.lineAt(pos);
	// 行内の Wiki 埋め込み。改行をまたいでよい
	const WIKI = /!\[\[[\s\S]*?\]\]/g;
	// 最初の埋め込み。無ければ null
	let match  = WIKI.exec(LINE.text);
	while (match) {
		// 埋め込みの文書上の開始
		const FROM = LINE.from + match.index;
		// 埋め込みの文書上の終端
		const TO   = FROM + match[0].length;
		// 位置がこの埋め込みに入るときだけ、その範囲を返す
		if (pos >= FROM && pos <= TO) {
			// 行スキャンで見つかった Wiki 埋め込み
			return {
				// 記法の開始
				from: FROM,
				// 記法の終端
				to: TO,
				// Wiki 埋め込み
				kind: 'WikiEmbed'
			};
		}

		match = WIKI.exec(LINE.text);
	}

	// 行内の標準画像
	const MARKDOWN = /!\[[^\]]*\]\([^)]+\)/g;
	match          = MARKDOWN.exec(LINE.text);
	while (match) {
		// 標準画像の文書上の開始
		const FROM = LINE.from + match.index;
		// 標準画像の文書上の終端
		const TO   = FROM + match[0].length;
		// 位置がこの画像に入るときだけ、その範囲を返す
		if (pos >= FROM && pos <= TO) {
			// 行スキャンで見つかった標準画像
			return {
				// 記法の開始
				from: FROM,
				// 記法の終端
				to: TO,
				// 標準画像
				kind: 'Image'
			};
		}

		match = MARKDOWN.exec(LINE.text);
	}

	return null;
}

/**
 * 指定位置が GFM 表の中か判定する
 * @param state - 状態
 * @param pos - 位置
 * @returns 指定位置が GFM 表の中なら true
 */
function IsInsideTable(state: EditorState, pos: number): boolean {
	// 位置の内側のノード。表まで親を辿る
	let current: SyntaxNode | null = syntaxTree(state).resolveInner(Math.min(pos, state.doc.length), 1);
	while (current) {
		// 表ノードに当たった位置はセル内として扱う
		if (current.name === 'Table') {
			return true;
		}

		current = current.parent;
	}

	return /^\s*\|/.test(state.doc.lineAt(pos).text);
}

/**
 * セル文字列内の先頭画像へ表示幅を書き戻した文字列を返す
 * @param text - セルソース
 * @param width - 幅（px）
 * @param escapePipe - 表セルなら `\|`。省略可
 * @returns 変更後。画像が無ければ null
 */
export function ReplaceImageWidthInCellText(text: string, width: number, escapePipe: boolean = true): string | null {
	// 下限 24px へ丸めた幅
	const ROUNDED      = Math.max(24, Math.round(width));
	// 組み立てへ渡す区切り。表セルなら `\|`
	const SIZE_OPTIONS = { escapePipe };
	// セル内の最初の Wiki 埋め込み
	const WIKI         = /!\[\[[\s\S]*?\]\]/;
	// 最初の一致。無ければ null
	const WIKI_MATCH   = WIKI.exec(text);
	// Wiki 埋め込みがあるセルは、その区間だけ幅を入れ替える
	if (WIKI_MATCH) {
		// サイズを除いたパス
		const { path: PATH } = SplitWikiEmbedTarget(WIKI_MATCH[0].slice(3, -2));
		// 幅を入れた埋め込み
		const INSERT         = FormatWikiEmbed(PATH, ROUNDED, SIZE_OPTIONS);
		return `${text.slice(0, WIKI_MATCH.index)}${INSERT}${text.slice(WIKI_MATCH.index + WIKI_MATCH[0].length)}`;
	}

	// セル内の最初の標準画像
	const MARKDOWN       = /!\[[^\]]*\]\([^)]+\)/;
	// 最初の一致。無ければ null
	const MARKDOWN_MATCH = MARKDOWN.exec(text);
	// 標準画像も無いセルは幅を書き戻さない
	if (!MARKDOWN_MATCH) {
		return null;
	}

	// 一致した記法の原文
	const RAW       = MARKDOWN_MATCH[0];
	// `](` の位置。形が崩れていれば -1
	const CLOSE_ALT = RAW.indexOf('](');
	// 区切りが無い記法は標準画像にしない
	if (CLOSE_ALT < 0) {
		return null;
	}

	// サイズを除いた alt
	const { alt: NAME } = SplitImageAlt(RAW.slice(2, CLOSE_ALT));
	// 幅を入れた標準画像
	const INSERT        = FormatMarkdownImage(NAME, RAW.slice(CLOSE_ALT + 2, -1), ROUNDED, SIZE_OPTIONS);
	return `${text.slice(0, MARKDOWN_MATCH.index)}${INSERT}${text.slice(MARKDOWN_MATCH.index + RAW.length)}`;
}
