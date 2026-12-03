/**
 * 画像記法の幅・高さトークンを解釈し、リサイズ後の記法へ組み立て直す
 * 状態は持たず、パス解決や DOM のサイズ計測は呼び出し側が行う
 * @file
 */
/**
 * 画像記法から取り出した表示サイズ
 * 幅も高さも px の整数。指定が無ければ null で、比率は呼び出し側が決める
 */
export type ImageDisplaySize = {
	/** 表示幅（px）。トークンが無ければ null */
	width: number | null;
	/** 表示高さ（px）。幅だけの指定では null */
	height: number | null;
};

/**
 * サイズ指定トークンを解釈する
 * `300` と `300x200` を受け、それ以降の `|left` などは無視する。解釈できないときは両方 null
 * @param token - `|` より後ろのサイズ指定。空文字はサイズ無し
 * @returns 幅と高さ（px）。数値でなければ両方 null
 */
export function ParseImageSizeToken(token: string): ImageDisplaySize {
	// サイズ指定の先頭トークン。`|` より後ろの配置指定は捨てる。空文字はサイズ無し
	const FIRST = token.split('|')[0]?.trim() ?? '';
	// `300` または `300x200` の一致。数値でなければ null
	const MATCH = /^(\d+)(?:x(\d+))?$/i.exec(FIRST);
	// 数値として読めなければ幅も高さも無い
	if (!MATCH) {
		// 解釈できないサイズ。両方未指定
		return {
			// 表示幅（px）。トークンが数値でないので null
			width: null,
			// 表示高さ（px）。トークンが数値でないので null
			height: null
		};
	}

	// トークンから取り出した表示サイズ。高さは幅だけの指定では無い
	return {
		// 表示幅（px）。整数。0 もトークンにあればそのまま入る
		width: Number(MATCH[1]),
		// 表示高さ（px）。`x` 以降が無ければ null
		height: MATCH[2] ? Number(MATCH[2]) : null
	};
}

/**
 * WikiEmbed のパスとサイズを分離する
 * 最初の `\|` を優先し、無ければ最初の `|` を区切りにする
 * @param raw - `![[...]]` の内側。括弧は含めない
 * @returns path はサイズを除いたパス、size は解釈した幅と高さ
 */
export function SplitWikiEmbedTarget(raw: string): { path: string; size: ImageDisplaySize } {
	// エスケープした区切り（\|）の位置。無いときは -1
	const ESCAPED = raw.indexOf('\\|');
	// エスケープした区切りがあれば、そこで分ける
	if (ESCAPED >= 0) {
		return {
			path: raw.slice(0, ESCAPED).trim(),
			size: ParseImageSizeToken(raw.slice(ESCAPED + 2))
		};
	}

	// 区切り（|）の位置。無いときは -1
	const PIPE = raw.indexOf('|');
	// 区切りが無ければ、サイズの指定は無い
	if (PIPE < 0) {
		return { path: raw.trim(), size: { width: null, height: null } };
	}

	return {
		path: raw.slice(0, PIPE).trim(),
		size: ParseImageSizeToken(raw.slice(PIPE + 1))
	};
}

/**
 * 標準画像の alt とサイズを分離する
 * 区切りの規則は splitWikiEmbedTarget と同じで、左側はパスではなく alt 文面
 * @param alt - `![alt](url)` の alt。サイズを含んでよい
 * @returns alt はサイズを除いた文面、size は解釈した幅と高さ
 */
export function SplitImageAlt(alt: string): { alt: string; size: ImageDisplaySize } {
	// エスケープした区切り（\|）の位置。無いときは -1
	const ESCAPED = alt.indexOf('\\|');
	// エスケープした区切りがあれば、そこで分ける
	if (ESCAPED >= 0) {
		return {
			alt: alt.slice(0, ESCAPED),
			size: ParseImageSizeToken(alt.slice(ESCAPED + 2))
		};
	}

	// 区切り（|）の位置。無いときは -1
	const PIPE = alt.indexOf('|');
	// 区切りが無ければ、サイズの指定は無い
	if (PIPE < 0) {
		return { alt, size: { width: null, height: null } };
	}

	return {
		alt: alt.slice(0, PIPE),
		size: ParseImageSizeToken(alt.slice(PIPE + 1))
	};
}

/**
 * WikiEmbed 記法を組み立てる
 * 幅が null または 0 以下のときはサイズ無しの `![[path]]` を返す
 * @param path - 画像パス。区切り文字のエスケープはしない
 * @param width - 幅（px）。null または 0 以下ならサイズを書かない
 * @param options - 表セル向けの区切り。escapePipe が true のとき `|` ではなく `\|` を使う。省略時は `|`
 * @returns `![[...]]` 形式の記法
 */
export function FormatWikiEmbed(path: string, width: number | null, options?: { escapePipe?: boolean }): string {
	// 幅が px として使えないときはサイズを書かない。null と 0 以下のどちらでもサイズ無し
	if (width === null || width <= 0) {
		return `![[${path}]]`;
	}

	// パスと幅の区切り。表セルでは `\|`、それ以外は `|`
	const DELIMITER = options?.escapePipe ? '\\|' : '|';
	return `![[${path}${DELIMITER}${Math.round(width)}]]`;
}

/**
 * 標準画像記法を組み立てる
 * 幅が有効なときだけ alt の後ろへサイズを付ける。高さは書かない
 * @param alt - サイズを含まない alt。空文字でもそのまま連結する
 * @param url - 画像の URL またはパス。括弧のエスケープはしない
 * @param width - 幅（px）。null または 0 以下なら alt だけを書く
 * @param options - 表セル向けの区切り。escapePipe が true のとき `|` ではなく `\|` を使う。省略時は `|`
 * @returns `![alt](url)` 形式の記法
 */
export function FormatMarkdownImage(alt: string, url: string, width: number | null, options?: { escapePipe?: boolean }): string {
	// alt と幅の区切り。表セルでは `\|`、それ以外は `|`。幅を書かないときも値は作る
	const DELIMITER = options?.escapePipe ? '\\|' : '|';
	// 記法に書く alt。幅が null でなく正のときだけ区切りと幅（px、四捨五入）を足す。どちらかが欠けても alt だけ
	const ALT_PART  = width !== null && width > 0 ? `${alt}${DELIMITER}${Math.round(width)}` : alt;
	return `![${ALT_PART}](${url})`;
}
