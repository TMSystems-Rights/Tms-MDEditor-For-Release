/**
 * 表セルの結合、配置、列幅、行高を読み書きし、占有グリッドと文書変更を返す
 * エディタへの dispatch は持たず、呼び出し側が変更を適用する
 * @file
 */
import type { TableCellNode, TableCellPosition, TableData, TableDocumentChange } from './tableWidget';

/** セル末尾が結合・配置・寸法の属性だけかを見る。実行中は変えない */
const CELL_ATTR_BLOCK_PATTERN = /^(?:\{(?:\s*(?:colspan|rowspan)\s*=\s*\d+|\s*align\s*=\s*(?:left|center|right|justify|start)|\s*valign\s*=\s*(?:top|middle|bottom|center|baseline)|\s*colwidths\s*=\s*[\d,]+|\s*rowheights\s*=\s*[\d,]+)+\})+$/i;
/** 属性名と値を取り出す。グローバル正規表現なので走査前に lastIndex を戻す */
const CELL_ATTR_PATTERN       = /(colspan|rowspan|align|valign|colwidths|rowheights)\s*=\s*([a-z0-9,]+)/gi;

/** セルの横位置。セルに属性が無いときは、区切り行に書いた列の横位置に従う */
export type CellAlign = 'left' | 'center' | 'right';
/** セルの縦位置。既定の上は属性に書かない */
export type CellValign = 'top' | 'middle' | 'bottom';

/** セル本文と、末尾属性から読んだ結合・配置・寸法 */
export type CellSpan = {
	/** 属性を除いたセル本文 */
	text: string;
	/** 横結合。属性が無ければ 1 */
	colspan: number;
	/** 縦結合。属性が無ければ 1 */
	rowspan: number;
	/** 横位置。属性が無ければ null で、表示は区切り行の列の横位置に従う */
	align: CellAlign | null;
	/** 縦位置。属性が無ければ top */
	valign: CellValign;
	/** 列幅（px）。未指定の列は 0 以下で、配列が空なら未設定 */
	colwidths: number[];
	/** 行高（px）。未指定は 0 以下 */
	rowheights: number[];
	/** 本文の後ろに残す空白。属性の外側 */
	suffix: string;
};

/** 表全体の列幅と行高。未設定の軸はプロパティを置かない */
export type TableSizeLayout = {
	/** 左からの列幅（px）。未設定ならプロパティ自体が無い */
	widths?: number[];
	/** 上からの行高（px）。見出し行を含む。未設定ならプロパティ自体が無い */
	heights?: number[];
};

/** セルへ書く配置の差分。指定した軸だけを変える */
export type TableAlignPatch = {
	/** 新しい横位置。未指定なら変えない */
	align?: CellAlign;
	/** 新しい縦位置。未指定なら変えない */
	valign?: CellValign;
};

/** セル選択の矩形。行と列は見出しを 0 とした両端を含む */
export type TableSelectionRect = {
	/** 矩形の上端。0 は見出し行 */
	startRow: number;
	/** 矩形の左端。0 始まり */
	startColumn: number;
	/** 矩形の下端。startRow 以上 */
	endRow: number;
	/** 矩形の右端。startColumn 以上 */
	endColumn: number;
};

/** 占有グリッドの1マス。結合で覆われたマスは原点を指す */
export type OccupancyCell = {
	/** このマスを所有するセルの行 */
	originRow: number;
	/** このマスを所有するセルの列 */
	originColumn: number;
	/** 所有セルの横結合 */
	colspan: number;
	/** 所有セルの縦結合 */
	rowspan: number;
	/** 他セルに覆われたマスなら true。原点自身は false */
	covered: boolean;
};

/** 表全体の占有。はみ出す結合は端で切ってある */
export type TableOccupancy = {
	/** 見出しを含む行数 */
	rowCount: number;
	/** 列数 */
	columnCount: number;
	/** 行、列の順のマス。範囲外参照はしない */
	cells: OccupancyCell[][];
};

/** 今の選択で結合と解除ができるかと、その矩形 */
export type TableMergeActionState = {
	/** 矩形を1セルへ結合できるなら true */
	canMerge: boolean;
	/** 矩形内の結合を解除できるなら true */
	canUnmerge: boolean;
	/** 操作対象の矩形 */
	rect: TableSelectionRect;
};

// ----------------------------------------------
// セル属性の読み書き
// ----------------------------------------------
/**
 * セル末尾の結合・配置・列幅・行高属性を読む
 * @param text - セルソース
 * @returns セル末尾の結合・配置・列幅・行高属性
 */
export function ParseCellSpan(text: string): CellSpan {
	// 末尾の空白を除いたセル。属性ブロックはこの末尾から読む
	const TRIMMED_END           = text.replace(/[ \t]+$/u, '');
	// 除いた末尾空白。属性の後ろへ戻す
	const TRAIL_WS              = text.slice(TRIMMED_END.length);
	// まだ本文側に残している文字列。属性を剥がすたびに短くなる
	let rest                    = TRIMMED_END;
	// 剥がした属性ブロック。後ろから足す
	let suffix                  = '';
	// 列結合。属性が無ければ 1
	let colspan                 = 1;
	// 行結合。属性が無ければ 1
	let rowspan                 = 1;
	// 横位置。属性が無ければ null で、区切り行の列の横位置に任せる
	let align: CellAlign | null = null;
	// 縦位置。属性が無ければ上
	let valign: CellValign      = 'top';
	// 列幅。属性が無ければ空
	let colwidths: number[]     = [];
	// 行高。属性が無ければ空
	let rowheights: number[]    = [];

	while (rest.length > 0) {
		// 末尾の `}`。属性ブロックの終わり
		const CLOSE = rest.lastIndexOf('}');
		// 末尾が `}` でない文字列は、もう属性ではない
		if (CLOSE !== rest.length - 1) {
			break;
		}

		// 対応する `{`。無ければ -1
		const OPEN = rest.lastIndexOf('{');
		// `{` が無い `}` は属性として剥がさない
		if (OPEN < 0) {
			break;
		}

		// `{` から末尾までの候補。形が違えば本文に残す
		const BLOCK = rest.slice(OPEN);
		// 属性の形でないブロックは本文の一部なので、ここで止める
		if (!CELL_ATTR_BLOCK_PATTERN.test(BLOCK)) {
			break;
		}

		CELL_ATTR_PATTERN.lastIndex       = 0;
		// ブロック内の最初の属性。無ければ null
		let match: RegExpExecArray | null = CELL_ATTR_PATTERN.exec(BLOCK);
		while (match) {
			// 属性名。大文字は小文字へ揃える。無名なら空
			const NAME  = (match[1] ?? '').toLowerCase();
			// 属性値。空でもよい
			const VALUE = match[2] ?? '';
			// 列結合だけ colspan を更新する。1 未満にはしない
			if (NAME === 'colspan') {
				colspan = Math.max(1, Number(VALUE));
				// 行結合だけ rowspan を更新する
			} else if (NAME === 'rowspan') {
				rowspan = Math.max(1, Number(VALUE));
				// 知っている横位置だけ align を更新する。未知の値は残す
			} else if (NAME === 'align') {
				align = NormalizeCellAlign(VALUE) ?? align;
				// 知っている縦位置だけ valign を更新する。未知の値は残す
			} else if (NAME === 'valign') {
				valign = NormalizeCellValign(VALUE) ?? valign;
				// 列幅のリストだけ colwidths を置き換える
			} else if (NAME === 'colwidths') {
				colwidths = ParseSizeList(VALUE);
				// 行高のリストだけ rowheights を置き換える
			} else if (NAME === 'rowheights') {
				rowheights = ParseSizeList(VALUE);
			}

			match = CELL_ATTR_PATTERN.exec(BLOCK);
		}

		suffix = BLOCK + suffix;
		rest   = rest.slice(0, OPEN).replace(/[ \t]+$/u, '');
	}

	return {
		// 属性を除いた本文。末尾空白は suffix 側
		text: rest,
		// 列結合。無ければ 1
		colspan,
		// 行結合。無ければ 1
		rowspan,
		// 横位置。無ければ null
		align,
		// 縦位置。無ければ上
		valign,
		// 列幅。無ければ空
		colwidths,
		// 行高。無ければ空
		rowheights,
		// 剥がした属性と、元の末尾空白
		suffix: suffix + TRAIL_WS
	};
}

/**
 * 結合・配置・列幅・行高属性をセル末尾へ付ける
 * 横位置は指定があれば左も書く。区切り行が右寄せや中央寄せの列で、このセルだけ左に戻すため
 * @param text - 本文
 * @param colspan - 列結合
 * @param rowspan - 行結合
 * @param align - 横位置。null は書かず、区切り行の列の横位置に従わせる。省略時は null
 * @param valign - 縦位置。上は書かない。省略時は上
 * @param colwidths - 列幅。省略可
 * @param rowheights - 行高。省略可
 * @returns 属性を付けたセル。書く属性が無ければ本文のまま
 */
export function FormatCellSpan(text: string, colspan: number, rowspan: number, align: CellAlign | null = null, valign: CellValign = 'top', colwidths: number[] = [], rowheights: number[] = []): string {
	// 列結合。1 未満や小数は 1
	const COLS            = Math.max(1, Math.floor(colspan));
	// 行結合。1 未満や小数は 1
	const ROWS            = Math.max(1, Math.floor(rowspan));
	// 書く属性。既定値は入れない
	const PARTS: string[] = [];
	// 2 列以上のときだけ colspan を書く
	if (COLS > 1) {
		PARTS.push(`colspan=${COLS}`);
	}

	// 2 行以上のときだけ rowspan を書く
	if (ROWS > 1) {
		PARTS.push(`rowspan=${ROWS}`);
	}

	// 横位置の指定があるときだけ align を書く。区切り行と違う左もここで残す
	if (align !== null) {
		PARTS.push(`align=${align}`);
	}

	// 上以外のときだけ valign を書く
	if (valign !== 'top') {
		PARTS.push(`valign=${valign}`);
	}

	// 列幅の属性値。すべて未指定なら null
	const WIDTH_LIST  = FormatSizeList(colwidths);
	// 行高の属性値。すべて未指定なら null
	const HEIGHT_LIST = FormatSizeList(rowheights);
	// 列幅があるときだけ colwidths を書く
	if (WIDTH_LIST) {
		PARTS.push(`colwidths=${WIDTH_LIST}`);
	}

	// 行高があるときだけ rowheights を書く
	if (HEIGHT_LIST) {
		PARTS.push(`rowheights=${HEIGHT_LIST}`);
	}

	return PARTS.length === 0 ? text : `${text}{${PARTS.join(' ')}}`;
}

/**
 * カンマ区切りの幅・高を読む。0 以下は未指定
 * @param value - 生値
 * @returns カンマ区切りの幅・高を読む。0 以下は未指定
 */
export function ParseSizeList(value: string): number[] {
	return value.split(',').map((part) => {
		// 1 要素の数値。空や不正は NaN
		const PARSED = Number(part.trim());
		return Number.isFinite(PARSED) && PARSED > 0 ? Math.round(PARSED) : 0;
	});
}

/**
 * 幅・高の配列を属性値にする。すべて未指定なら書かない
 * @param values - 値
 * @returns 幅・高の配列を属性値にする。すべて未指定なら書かない。無ければ null
 */
export function FormatSizeList(values: number[]): string | null {
	// 空、またはすべて 0 以下の配列は属性にしない。どちらか一方でも null
	if (values.length === 0 || values.every((value) => value <= 0)) {
		return null;
	}

	return values.map((value) => (value > 0 ? String(Math.round(value)) : '')).join(',');
}

/**
 * 見出し左上セルから列幅・行高を読む
 * @param data - 表
 * @returns 見出し左上セルから列幅・行高
 */
export function ReadTableLayout(data: TableData): TableSizeLayout {
	// 左上セルの属性。見出しが無ければ空文字から読む
	const SPAN = ParseCellSpan(data.headerSources[0]?.text ?? '');
	// 配列があるときだけレイアウトへ移す。空はプロパティを置かない
	return {
		// 列幅。空なら undefined
		widths: SPAN.colwidths.length > 0 ? [...SPAN.colwidths] : undefined,
		// 行高。空なら undefined
		heights: SPAN.rowheights.length > 0 ? [...SPAN.rowheights] : undefined
	};
}

/**
 * 見出し左上セルへ列幅・行高を書く変更を返す
 * @param data - 表
 * @param layout - レイアウト
 * @returns 見出し左上セルへ列幅・行高を書く変更
 */
export function BuildTableLayoutChange(data: TableData, layout: TableSizeLayout): TableDocumentChange | null {
	// 左上セル。見出しが無ければ変更を作らない
	const SOURCE = data.headerSources[0];
	// 見出しセルが無い表はレイアウトを書けない
	if (!SOURCE) {
		return null;
	}

	// 既存の本文、結合、配置。幅と高さだけ差し替える
	const PARSED = ParseCellSpan(SOURCE.text);
	// 幅と高さを書き戻したセル。他の属性は維持する
	const INSERT = FormatCellSpan(PARSED.text, PARSED.colspan, PARSED.rowspan, PARSED.align, PARSED.valign, layout.widths ?? [], layout.heights ?? []);
	// 書き戻し結果が元と同じなら文書を変えない
	if (INSERT === SOURCE.text) {
		return null;
	}

	// 左上セルだけを置き換える変更
	return {
		// セルの開始
		from: SOURCE.from,
		// セルの終端
		to: SOURCE.to,
		// 幅と高さを入れたセル
		insert: INSERT
	};
}

/**
 * 配置用 CSS クラスを返す
 * 横位置はセルの属性を優先し、属性が無ければ区切り行の列の横位置を使う
 * @param span - セルの属性から読んだ配置
 * @param columnAlign - 区切り行から読んだ列の横位置。省略時は左
 * @returns 配置用 CSS クラス。左詰めかつ上詰めなら空文字
 */
export function CellAlignmentClassNames(span: Pick<CellSpan, 'align' | 'valign'>, columnAlign: CellAlign = 'left'): string {
	// 既定以外の配置クラス。両方既定なら空
	const PARTS: string[] = [];
	// 表示に使う横位置。セルの属性が無ければ区切り行の横位置
	const ALIGN           = ResolveCellAlign(span.align, columnAlign);
	// 左以外の横位置だけクラスを足す
	if (ALIGN !== 'left') {
		PARTS.push(`cm-md-table-align-${ALIGN}`);
	}

	// 上以外の縦位置だけクラスを足す
	if (span.valign !== 'top') {
		PARTS.push(`cm-md-table-valign-${span.valign}`);
	}

	return PARTS.join(' ');
}

/**
 * 横位置の別名を正規化する
 * @param value - 生値
 * @returns 正規化した横位置の別名
 */
export function NormalizeCellAlign(value: string): CellAlign | null {
	// 比較用の小文字。前後空白は除く
	const LOWER = value.trim().toLowerCase();
	// center だけ中央にする
	if (LOWER === 'center') {
		return 'center';
	}

	// right と end は右寄せ。どちらか一方でも右
	if (LOWER === 'right' || LOWER === 'end') {
		return 'right';
	}

	// left、justify、start は左寄せ。どれか一つでも左
	if (LOWER === 'left' || LOWER === 'justify' || LOWER === 'start') {
		return 'left';
	}

	return null;
}

/**
 * 縦位置の別名を正規化する
 * @param value - 生値
 * @returns 正規化した縦位置の別名
 */
export function NormalizeCellValign(value: string): CellValign | null {
	// 比較用の小文字。前後空白は除く
	const LOWER = value.trim().toLowerCase();
	// middle と center は縦の中央。どちらか一方でも中央
	if (LOWER === 'middle' || LOWER === 'center') {
		return 'middle';
	}

	// bottom だけ下寄せ
	if (LOWER === 'bottom') {
		return 'bottom';
	}

	// top と baseline は上寄せ。どちらか一方でも上
	if (LOWER === 'top' || LOWER === 'baseline') {
		return 'top';
	}

	return null;
}

/**
 * 表データの論理行数を返す（見出し行を含む）
 * @param data - 表
 * @returns 表データの論理行数を返す（見出し行を含む）
 */
export function GetTableRowCount(data: TableData): number {
	return 1 + data.rowSources.length;
}

/**
 * 指定マスのセルソース文字列を返す
 * @param data - 表
 * @param position - 位置
 * @returns 指定マスのセルソース文字列
 */
export function GetTableCellText(data: TableData, position: TableCellPosition): string {
	// 見出し行は headerSources から取る。範囲外は空
	if (position.row === 0) {
		return data.headerSources[position.column]?.text ?? '';
	}

	return data.rowSources[position.row - 1]?.[position.column]?.text ?? '';
}

// ----------------------------------------------
// 区切り行の横位置
// ----------------------------------------------
/**
 * セルに表示する横位置を決める。セルの属性を優先し、属性が無ければ区切り行の列の横位置を使う
 * @param cellAlign - セルの属性から読んだ横位置。null は属性が無い
 * @param columnAlign - 区切り行から読んだ列の横位置
 * @returns 表示に使う横位置
 */
export function ResolveCellAlign(cellAlign: CellAlign | null, columnAlign: CellAlign): CellAlign {
	return cellAlign ?? columnAlign;
}

/**
 * 区切り行の1セルから列の横位置を読む
 * `:-:` は中央、`-:` は右、`:-` と `-` は左とする。区切りの形でないセルも左
 * @param cell - 区切り行の1セル。前後の空白を含んでよい
 * @returns 列の横位置
 */
export function ParseDelimiterCellAlign(cell: string): CellAlign {
	// 前後空白を除いたセル。`:---:` などの形
	const TRIMMED = cell.trim();
	// 区切りの形でないセルは、横位置を書いていないものとして左にする
	if (!/^:?-+:?$/u.test(TRIMMED)) {
		return 'left';
	}

	// 右端のコロンの有無。右寄せと中央寄せの印
	const RIGHT_COLON = TRIMMED.endsWith(':');
	// 両端にコロンがあるときは中央寄せ。右端だけでは入らない
	if (RIGHT_COLON && TRIMMED.startsWith(':')) {
		return 'center';
	}

	return RIGHT_COLON ? 'right' : 'left';
}

/**
 * 区切り行から列ごとの横位置を読む。左端と右端の `|` は無くてもよい
 * @param line - 区切り行の文字列
 * @returns 左の列から順の横位置。列が無ければ空配列
 */
export function ParseDelimiterRowAligns(line: string): CellAlign[] {
	// 前後空白と、左端・右端の `|` を除いた行
	const INNER = line.trim().replace(/^\|/u, '').replace(/\|$/u, '');
	// 中身が無い行は列も無い
	if (INNER.trim().length === 0) {
		return [];
	}

	return INNER.split('|').map((cell) => ParseDelimiterCellAlign(cell));
}

/**
 * 区切り行から読んだ列の横位置を返す
 * @param data - 表
 * @param column - 列番号。0 始まり
 * @returns 列の横位置。区切り行にその列が無ければ左
 */
export function GetTableColumnAlign(data: TableData, column: number): CellAlign {
	return data.columnAligns[column] ?? 'left';
}

/**
 * 区切り行の1セルを、指定した横位置の形へ書き換える
 * 左は `:---`、中央は `:---:`、右は `---:` にする。前後の空白と元の幅はなるべく保つ
 * @param cell - 区切り行の1セル。`|` は含まない
 * @param align - 新しい横位置
 * @returns 書き換えたセル。ハイフンは 3 つより少なくしない
 */
export function FormatDelimiterCell(cell: string, align: CellAlign): string {
	// セルの前の空白。書き換えた後も残す
	const LEADING  = /^\s*/u.exec(cell)?.[0] ?? '';
	// セルの後ろの空白。前の空白と重ならないよう、前の空白を除いた残りから取る
	const TRAILING = /\s*$/u.exec(cell.slice(LEADING.length))?.[0] ?? '';
	// 付けるコロンの数。中央は両端、左と右は片側だけ
	const COLONS   = align === 'center' ? 2 : 1;
	// ハイフンの並び。元の幅からコロンの分を引き、3 つより少なくしない
	const DASHES   = '-'.repeat(Math.max(3, cell.trim().length - COLONS));
	// 中央寄せは両端にコロンを付ける
	if (align === 'center') {
		return `${LEADING}:${DASHES}:${TRAILING}`;
	}

	// 右寄せは右端にコロンを付ける
	if (align === 'right') {
		return `${LEADING}${DASHES}:${TRAILING}`;
	}

	return `${LEADING}:${DASHES}${TRAILING}`;
}

/**
 * 区切り行のうち、指定した列範囲の横位置を書き換える
 * 区切り行に無い列は足さず、そのままにする
 * @param line - 区切り行の文字列
 * @param startColumn - 書き換える左端の列。0 始まり
 * @param endColumn - 書き換える右端の列。startColumn 以上
 * @param align - 新しい横位置
 * @returns 書き換えた区切り行。対象の列が無ければ元の文字列
 */
export function ReplaceDelimiterRowAligns(line: string, startColumn: number, endColumn: number, align: CellAlign): string {
	// `|` で分けた断片。左端と右端の `|` の外側は、空白だけの断片になる
	const PARTS  = line.split('|');
	// 列の数え始め。先頭が空白だけなら左端に `|` があるので、次の断片から数える
	const OFFSET = PARTS.length > 1 && PARTS[0]!.trim() === '' ? 1 : 0;
	// 列として数える断片の終わり。右端の `|` の後ろの空白だけの断片は列ではない
	const LIMIT  = PARTS.length > 1 && PARTS[PARTS.length - 1]!.trim() === '' ? PARTS.length - 1 : PARTS.length;
	for (let column = Math.max(0, startColumn); column <= endColumn; column += 1) {
		// 列に当たる断片の位置
		const INDEX = column + OFFSET;
		// 区切り行より右の列は書き換えない
		if (INDEX >= LIMIT) {
			break;
		}

		PARTS[INDEX] = FormatDelimiterCell(PARTS[INDEX]!, align);
	}

	return PARTS.join('|');
}

// ----------------------------------------------
// 占有グリッド
// ----------------------------------------------
/**
 * 占有グリッドを組み立てる。はみ出す結合は表の端で切る
 * @param data - 表
 * @param readText - セル文字列。省略可
 * @returns 占有グリッドを組み立てる。はみ出す結合は表の端で切る
 */
export function BuildTableOccupancy(data: TableData, readText: (row: number, column: number) => string = (row, column) => GetTableCellText(data, { row, column })): TableOccupancy {
	// 見出しを含む行数
	const ROW_COUNT                = GetTableRowCount(data);
	// 見出しと各行の最大列数。どちらも空なら 0
	const COLUMN_COUNT             = Math.max(data.headerSources.length, ...data.rowSources.map((row) => row.length), 0);
	// マスごとの占有。初期は結合なし
	const CELLS: OccupancyCell[][] = [];
	for (let row = 0; row < ROW_COUNT; row += 1) {
		// この行の初期マス。すべて自分自身が原点
		const LINE: OccupancyCell[] = [];
		for (let column = 0; column < COLUMN_COUNT; column += 1) {
			// まだ結合を当てる前のマス。覆われていない
			LINE.push({
				// 初期の原点行。自分自身
				originRow: row,
				// 初期の原点列。自分自身
				originColumn: column,
				// 初期の列結合。1
				colspan: 1,
				// 初期の行結合。1
				rowspan: 1,
				// 初期は覆われていない
				covered: false
			});
		}

		CELLS.push(LINE);
	}

	for (let row = 0; row < ROW_COUNT; row += 1) {
		for (let column = 0; column < COLUMN_COUNT; column += 1) {
			// すでに他セルに覆われたマスは、自分の属性で上書きしない
			if (CELLS[row]![column]!.covered) {
				continue;
			}

			// このマスの結合属性
			const SPAN    = ParseCellSpan(readText(row, column));
			// 表の右端で切った列結合。1 未満にはしない
			const COLSPAN = Math.min(Math.max(1, SPAN.colspan), COLUMN_COUNT - column);
			// 表の下端で切った行結合。1 未満にはしない
			const ROWSPAN = Math.min(Math.max(1, SPAN.rowspan), ROW_COUNT - row);
			for (let rowOffset = 0; rowOffset < ROWSPAN; rowOffset += 1) {
				for (let colOffset = 0; colOffset < COLSPAN; colOffset += 1) {
					// 結合が覆うマス。原点は起点セル
					const TARGET        = CELLS[row + rowOffset]![column + colOffset]!;
					TARGET.originRow    = row;
					TARGET.originColumn = column;
					TARGET.colspan      = COLSPAN;
					TARGET.rowspan      = ROWSPAN;
					TARGET.covered      = rowOffset > 0 || colOffset > 0;
				}
			}
		}
	}

	return {
		// 見出しを含む行数
		rowCount: ROW_COUNT,
		// 最大列数
		columnCount: COLUMN_COUNT,
		// マスごとの原点と覆い
		cells: CELLS
	};
}

/**
 * マスが他セルに覆われているか
 * @param occupancy - 占有
 * @param position - 位置
 * @returns マスが他セルに覆われているかなら true
 */
export function IsCoveredTableCell(occupancy: TableOccupancy, position: TableCellPosition): boolean {
	return occupancy.cells[position.row]?.[position.column]?.covered === true;
}

/**
 * 表示上の原点位置を返す
 * @param occupancy - 占有
 * @param position - 位置
 * @returns 表示上の原点位置
 */
export function GetTableCellOrigin(occupancy: TableOccupancy, position: TableCellPosition): TableCellPosition {
	// この位置の占有。範囲外なら undefined
	const CELL = occupancy.cells[position.row]?.[position.column];
	// 範囲外は渡された位置をそのまま原点にする
	if (!CELL) {
		return position;
	}

	// 覆いの起点。覆われていなければ自分自身
	return {
		// 起点の行
		row: CELL.originRow,
		// 起点の列
		column: CELL.originColumn
	};
}

/**
 * 選択範囲を正規化する
 * @param anchor - 始点
 * @param focus - 終点
 * @returns 正規化した選択範囲
 */
export function NormalizeTableSelectionRect(anchor: TableCellPosition, focus: TableCellPosition): TableSelectionRect {
	// 始点と終点の小さい方を開始、大きい方を終了にした矩形
	return {
		// 上端。行の小さい方
		startRow: Math.min(anchor.row, focus.row),
		// 左端。列の小さい方
		startColumn: Math.min(anchor.column, focus.column),
		// 下端。行の大きい方
		endRow: Math.max(anchor.row, focus.row),
		// 右端。列の大きい方
		endColumn: Math.max(anchor.column, focus.column)
	};
}

/**
 * 結合用の矩形として塗る範囲か。1セルだけの選択は編集ハイライトと重なるので塗らない
 * @param rect - 矩形
 * @returns 結合用の矩形として塗る範囲か。1セルだけの選択は編集ハイライトと重なるので塗らないなら true
 */
export function IsMultiCellTableSelectionRect(rect: TableSelectionRect): boolean {
	return rect.startRow !== rect.endRow || rect.startColumn !== rect.endColumn;
}

/** セルが選択に入るかと、選択外周のどの辺に乗るか */
export type TableCellSelectionEdges = {
	/** 選択矩形に入るなら true */
	selected: boolean;
	/** 選択の上辺なら true */
	north: boolean;
	/** 選択の下辺なら true */
	south: boolean;
	/** 選択の右辺なら true */
	east: boolean;
	/** 選択の左辺なら true */
	west: boolean;
};

/**
 * セルが選択範囲に入るかと、範囲外周のどの辺かを返す
 * @param origin - セル原点
 * @param rowSpan - 行結合
 * @param colSpan - 列結合
 * @param rect - 選択矩形
 * @returns セルが選択範囲に入るかと、範囲外周のどの辺か
 */
export function DescribeTableCellSelection(origin: TableCellPosition, rowSpan: number, colSpan: number, rect: TableSelectionRect): TableCellSelectionEdges {
	// 行結合。1 未満は 1
	const SAFE_ROW_SPAN  = Math.max(1, rowSpan);
	// 列結合。1 未満は 1
	const SAFE_COL_SPAN  = Math.max(1, colSpan);
	// 結合が占める最終行
	const OCCUPY_END_ROW = origin.row + SAFE_ROW_SPAN - 1;
	// 結合が占める最終列
	const OCCUPY_END_COL = origin.column + SAFE_COL_SPAN - 1;
	// 原点が選択矩形の中にあるか。どれか一つが外れても false
	const SELECTED       = origin.row >= rect.startRow && origin.row <= rect.endRow && origin.column >= rect.startColumn && origin.column <= rect.endColumn;
	// 選択外のセルは辺も持たない
	if (!SELECTED) {
		// 選択外。辺はすべて false
		return {
			// 選択に入らない
			selected: false,
			// 上辺ではない
			north: false,
			// 下辺ではない
			south: false,
			// 右辺ではない
			east: false,
			// 左辺ではない
			west: false
		};
	}

	// 選択内のセルと、範囲の外周に乗っている辺
	return {
		// 選択に入る
		selected: true,
		// 原点行が選択の上端
		north: origin.row === rect.startRow,
		// 結合の最終行が選択の下端
		south: OCCUPY_END_ROW === rect.endRow,
		// 結合の最終列が選択の右端
		east: OCCUPY_END_COL === rect.endColumn,
		// 原点列が選択の左端
		west: origin.column === rect.startColumn
	};
}

/**
 * 矩形内のマスを列挙する
 * @param rect - 矩形
 * @returns 矩形内のマスを列挙する
 */
export function ListTableSelectionCells(rect: TableSelectionRect): TableCellPosition[] {
	// 矩形内のマス。行優先
	const CELLS: TableCellPosition[] = [];
	for (let row = rect.startRow; row <= rect.endRow; row += 1) {
		for (let column = rect.startColumn; column <= rect.endColumn; column += 1) {
			// 矩形内の 1 マス
			CELLS.push({
				// 行。見出しは 0
				row,
				// 列。0 始まり
				column
			});
		}
	}

	return CELLS;
}

/**
 * 結合／解除の可否を返す
 * @param data - 表
 * @param rect - 選択
 * @returns 結合／解除の可否
 */
export function GetTableMergeActionState(data: TableData, rect: TableSelectionRect): TableMergeActionState {
	// 結合の占有。覆われたマスは結合の起点にしない
	const OCCUPANCY = BuildTableOccupancy(data);
	// 表の端へ収めた選択
	const CLAMPED   = ClampSelectionRect(rect, OCCUPANCY);
	// 選択の列数。1 なら横結合は不要
	const WIDTH     = CLAMPED.endColumn - CLAMPED.startColumn + 1;
	// 選択の行数。1 なら縦結合は不要
	const HEIGHT    = CLAMPED.endRow - CLAMPED.startRow + 1;
	// 選択内のマス
	const CELLS     = ListTableSelectionCells(CLAMPED);
	// 2 マス以上で、かつ全マスが未結合の起点なら結合できる。どちらか一方が欠けても false
	const CAN_MERGE =
		(WIDTH > 1 || HEIGHT > 1) &&
		CELLS.every((position) => {
			// このマスの占有。範囲外は undefined
			const CELL = OCCUPANCY.cells[position.row]?.[position.column];
			return CELL !== undefined && !CELL.covered && CELL.colspan === 1 && CELL.rowspan === 1;
		});
	// 解除できるか。結合したセルを 1 つでも含めば true
	const CAN_UNMERGE = CELLS.some((position) => {
		// このマスの占有。範囲外は undefined
		const CELL = OCCUPANCY.cells[position.row]?.[position.column];
		return CELL !== undefined && !CELL.covered && (CELL.colspan > 1 || CELL.rowspan > 1);
	});

	return {
		// 未結合の複数マスを 1 セルにできるか
		canMerge: CAN_MERGE,
		// 選択内に結合済みの起点があるか
		canUnmerge: CAN_UNMERGE,
		// 端に収めた選択
		rect: CLAMPED
	};
}

// ----------------------------------------------
// 結合と配置の文書変更
// ----------------------------------------------
/**
 * セル結合の文書変更を返す
 * @param data - 表
 * @param rect - 選択
 * @returns セル結合の文書変更
 */
export function BuildMergeTableCellsChanges(data: TableData, rect: TableSelectionRect): TableDocumentChange[] | null {
	// 結合できるかの判定。できない選択は変更を作らない
	const STATE = GetTableMergeActionState(data, rect);
	// 結合できない選択は null
	if (!STATE.canMerge) {
		return null;
	}

	// 結合の起点。選択の左上
	const ORIGIN = {
		// 起点の行
		row: STATE.rect.startRow,
		// 起点の列
		column: STATE.rect.startColumn
	};
	// 起点セルのソース。範囲外なら null
	const SOURCE = GetCellSource(data, ORIGIN);
	// 起点のソースが無い選択は結合しない
	if (!SOURCE) {
		return null;
	}

	// 起点の本文と配置。結合数だけ書き換える
	const PARSED                         = ParseCellSpan(SOURCE.text);
	// 選択の列数。起点へ書く colspan
	const COLSPAN                        = STATE.rect.endColumn - STATE.rect.startColumn + 1;
	// 選択の行数。起点へ書く rowspan
	const ROWSPAN                        = STATE.rect.endRow - STATE.rect.startRow + 1;
	// 起点へ結合属性を書く変更。他セルの消去は後から足す
	const CHANGES: TableDocumentChange[] = [
		{
			// 起点セルの開始
			from: SOURCE.from,
			// 起点セルの終端
			to: SOURCE.to,
			insert: FormatCellSpan(PARSED.text, COLSPAN, ROWSPAN, PARSED.align, PARSED.valign, PARSED.colwidths, PARSED.rowheights)
		}
	];

	for (const POSITION of ListTableSelectionCells(STATE.rect)) {
		// 起点自身は結合属性を残すので空にしない。行と列の両方が起点のときだけ飛ばす
		if (POSITION.row === ORIGIN.row && POSITION.column === ORIGIN.column) {
			continue;
		}

		// 起点以外のセル。範囲外なら null
		const OTHER = GetCellSource(data, POSITION);
		// 中身があるセルだけ空文字で消す。空や範囲外は変更しない。どちらか一方でも push しない
		if (OTHER && OTHER.text.length > 0) {
			// 結合に飲み込まれるセルを空にする
			CHANGES.push({
				// セルの開始
				from: OTHER.from,
				// セルの終端
				to: OTHER.to,
				// 中身を消す
				insert: ''
			});
		}
	}

	return SortChangesDescending(CHANGES);
}

/**
 * 結合解除の文書変更を返す
 * @param data - 表
 * @param rect - 選択
 * @returns 結合解除の文書変更
 */
export function BuildUnmergeTableCellsChanges(data: TableData, rect: TableSelectionRect): TableDocumentChange[] | null {
	// 結合の占有。同じ起点を二度処理しない
	const OCCUPANCY                      = BuildTableOccupancy(data);
	// 表の端へ収めた選択
	const CLAMPED                        = ClampSelectionRect(rect, OCCUPANCY);
	// 処理済みの「行:列」。同じ起点の重複を避ける
	const SEEN                           = new Set<string>();
	// 結合属性を 1 に戻す変更。無ければ null を返す
	const CHANGES: TableDocumentChange[] = [];

	/**
	 * セルソース末尾の結合属性だけを外す
	 * @param position - 位置
	 */
	const CONSIDER = (position: { row: number; column: number }): void => {
		// 同じマスを二度見ないためのキー
		const KEY = `${position.row}:${position.column}`;
		// すでに見たマスは属性を二重に外さない
		if (SEEN.has(KEY)) {
			return;
		}

		SEEN.add(KEY);
		// このマスのソース。範囲外なら null
		const SOURCE = GetCellSource(data, position);
		// ソースが無いマスは解除しない
		if (!SOURCE) {
			return;
		}

		// いまの結合と配置
		const PARSED = ParseCellSpan(SOURCE.text);
		// 列も行も 1 のセルは解除する属性が無い。どちらか一方が 1 を超えていれば続ける
		if (PARSED.colspan <= 1 && PARSED.rowspan <= 1) {
			return;
		}

		// 結合だけ 1 に戻したセル。配置と寸法は残す
		const NEXT = FormatCellSpan(PARSED.text, 1, 1, PARSED.align, PARSED.valign, PARSED.colwidths, PARSED.rowheights);
		// 書き戻し結果が元と違うときだけ変更に足す
		if (NEXT !== SOURCE.text) {
			// 結合を外したセル
			CHANGES.push({
				// セルの開始
				from: SOURCE.from,
				// セルの終端
				to: SOURCE.to,
				// 結合を 1 に戻した本文
				insert: NEXT
			});
		}
	};

	CONSIDER({
		// 選択の上端
		row: CLAMPED.startRow,
		// 選択の左端
		column: CLAMPED.startColumn
	});
	for (const POSITION of ListTableSelectionCells(CLAMPED)) {
		CONSIDER(GetTableCellOrigin(OCCUPANCY, POSITION));
		CONSIDER(POSITION);
	}

	return CHANGES.length > 0 ? SortChangesDescending(CHANGES) : null;
}

/**
 * 選択範囲の原点セルへ配置を書く変更を返す
 * 横位置が原点の列の区切り行と同じときは、セルの属性を外して区切り行に従わせる
 * @param data - 表
 * @param rect - 選択
 * @param patch - 変更する配置
 * @returns 選択範囲の原点セルへ配置を書く変更
 */
export function BuildAlignTableCellsChanges(data: TableData, rect: TableSelectionRect, patch: TableAlignPatch): TableDocumentChange[] | null {
	// 横も縦も変えない指定は文書を変えない。どちらか一方が無いだけでは null にしない
	if (patch.align === undefined && patch.valign === undefined) {
		return null;
	}

	// 結合の占有。覆われたマスは原点へまとめる
	const OCCUPANCY                      = BuildTableOccupancy(data);
	// 表の端へ収めた選択
	const CLAMPED                        = ClampSelectionRect(rect, OCCUPANCY);
	// 処理済みの原点。同じ結合を二度書かない
	const SEEN                           = new Set<string>();
	// 配置を書いた変更。無ければ null
	const CHANGES: TableDocumentChange[] = [];
	for (const POSITION of ListTableSelectionCells(CLAMPED)) {
		// 覆いの起点。配置は起点だけへ書く
		const ORIGIN = GetTableCellOrigin(OCCUPANCY, POSITION);
		// 同じ起点を二度見ないためのキー
		const KEY    = `${ORIGIN.row}:${ORIGIN.column}`;
		// すでに書いた起点は飛ばす
		if (SEEN.has(KEY)) {
			continue;
		}

		SEEN.add(KEY);
		// 起点セルのソース。範囲外なら null
		const SOURCE = GetCellSource(data, ORIGIN);
		// ソースが無い起点は配置を書けない
		if (!SOURCE) {
			continue;
		}

		// いまの本文、結合、配置、寸法
		const PARSED       = ParseCellSpan(SOURCE.text);
		// 原点の列の区切り行の横位置。セルに属性が無いときの表示
		const COLUMN_ALIGN = GetTableColumnAlign(data, ORIGIN.column);
		// 書く横位置。横位置の指定が無ければ元の属性を残す
		let align          = PARSED.align;
		// 横位置の指定があるときは、区切り行と同じなら属性を外し、違えばセルへ書く
		if (patch.align !== undefined) {
			align = patch.align === COLUMN_ALIGN ? null : patch.align;
		}

		// 指定が無い軸は元の配置を残したセル
		const INSERT = FormatCellSpan(PARSED.text, PARSED.colspan, PARSED.rowspan, align, patch.valign ?? PARSED.valign, PARSED.colwidths, PARSED.rowheights);
		// 書き戻し結果が元と違うときだけ変更に足す
		if (INSERT !== SOURCE.text) {
			// 配置を更新した起点セル
			CHANGES.push({
				// セルの開始
				from: SOURCE.from,
				// セルの終端
				to: SOURCE.to,
				// 配置を差し替えた本文
				insert: INSERT
			});
		}
	}

	return CHANGES.length > 0 ? SortChangesDescending(CHANGES) : null;
}

/**
 * 列範囲の横位置を区切り行へ書く変更を返す
 * その列のセルにある横位置の属性（align）は、値にかかわらずすべて外し、列の横位置に揃える。縦位置、結合、寸法の属性は残す
 * @param data - 表
 * @param startColumn - 左端の列。0 始まり
 * @param endColumn - 右端の列。startColumn より左でもよい
 * @param align - 新しい横位置
 * @returns 区切り行とセルの変更。区切り行が無い、または何も変わらなければ null
 */
export function BuildAlignTableColumnsChanges(data: TableData, startColumn: number, endColumn: number, align: CellAlign): TableDocumentChange[] | null {
	// 書き換える区切り行。無ければ列の横位置を書けない
	const DELIMITER = data.delimiterSource;
	// 区切り行が無い表は文書を変えない
	if (!DELIMITER) {
		return null;
	}

	// 結合の占有。列数と、覆われたマスの判定に使う
	const OCCUPANCY                      = BuildTableOccupancy(data);
	// 表の列へ収めた左端
	const FIRST                          = Math.max(0, Math.min(startColumn, endColumn));
	// 表の列へ収めた右端
	const LAST                           = Math.min(OCCUPANCY.columnCount - 1, Math.max(startColumn, endColumn));
	// 区切り行とセルの変更。何も変わらなければ空
	const CHANGES: TableDocumentChange[] = [];
	// 列範囲が表に無いときは文書を変えない
	if (LAST < FIRST) {
		return null;
	}

	// 横位置を書き換えた区切り行
	const NEXT_DELIMITER = ReplaceDelimiterRowAligns(DELIMITER.text, FIRST, LAST, align);
	// 区切り行が変わるときだけ変更に足す
	if (NEXT_DELIMITER !== DELIMITER.text) {
		// 区切り行の置換
		CHANGES.push({
			// 区切り行の開始
			from: DELIMITER.from,
			// 区切り行の終端
			to: DELIMITER.to,
			// 横位置を書き換えた区切り行
			insert: NEXT_DELIMITER
		});
	}

	for (let row = 0; row < OCCUPANCY.rowCount; row += 1) {
		for (let column = FIRST; column <= LAST; column += 1) {
			// 見るマスの位置。行は見出しが 0
			const POSITION = {
				// 行番号
				row,
				// 列番号
				column
			};
			// 覆われたマスは原点のセルが属性を持つので飛ばす
			if (IsCoveredTableCell(OCCUPANCY, POSITION)) {
				continue;
			}

			// マスのセルソース。範囲外なら null
			const SOURCE = GetCellSource(data, POSITION);
			// ソースが無いマスは書き換えない
			if (!SOURCE) {
				continue;
			}

			// いまの本文、結合、配置、寸法
			const PARSED = ParseCellSpan(SOURCE.text);
			// 横位置の属性が無いセルは、すでに列の横位置に従うので書き換えない
			if (PARSED.align === null) {
				continue;
			}

			// 横位置の属性を外したセル。値が列と違っても外す
			CHANGES.push({
				// セルの開始
				from: SOURCE.from,
				// セルの終端
				to: SOURCE.to,
				// 横位置の属性だけ外した本文
				insert: FormatCellSpan(PARSED.text, PARSED.colspan, PARSED.rowspan, null, PARSED.valign, PARSED.colwidths, PARSED.rowheights)
			});
		}
	}

	return CHANGES.length > 0 ? SortChangesDescending(CHANGES) : null;
}

/**
 * 表示用 AST から末尾の結合・配置属性を除く
 * @param nodes - セル AST
 * @param sourceText - セルソース
 * @returns 表示用 AST から末尾の結合・配置属性を除く
 */
export function StripCellSpanFromNodes(nodes: TableCellNode[], sourceText: string): TableCellNode[] {
	// 属性として付いた末尾。空白だけなら空
	const SUFFIX = ParseCellSpan(sourceText).suffix.trim();
	// 属性が無いセルはノードをそのまま返す
	if (!SUFFIX) {
		return nodes;
	}

	return TrimNodesSuffix(nodes, SUFFIX);
}

/**
 * 横移動は覆われているマスを飛ばし、縦移動は覆いの原点へ入る隣接セルを返す
 * @param data - 表
 * @param position - 現在位置
 * @param direction - 方向
 * @returns 横移動は覆われているマスを飛ばし、縦移動は覆いの原点へ入る隣接セル
 */
export function GetVisibleAdjacentTableCellPosition(data: TableData, position: TableCellPosition, direction: 'next' | 'previous' | 'up' | 'down'): TableCellPosition | null {
	// 結合の占有。空の表は隣を返さない
	const OCCUPANCY = BuildTableOccupancy(data);
	// 列か行が 0 の表は移動先が無い。どちらか一方でも null
	if (OCCUPANCY.columnCount === 0 || OCCUPANCY.rowCount === 0) {
		return null;
	}

	// いまのセルの起点。覆われたマスからでも起点へ戻す
	const ORIGIN = GetTableCellOrigin(OCCUPANCY, position);
	// 起点の占有。範囲外なら undefined
	const CELL   = OCCUPANCY.cells[ORIGIN.row]?.[ORIGIN.column];
	// 起点が無い位置は隣を決めない
	if (!CELL) {
		return null;
	}

	// 右隣は、結合の右端の次から見えるセルを探す
	if (direction === 'next') {
		return FindVisibleCell(OCCUPANCY, ORIGIN.row, ORIGIN.column + CELL.colspan, 1, true);
	}

	// 左隣は、起点の直前から見えるセルを探す
	if (direction === 'previous') {
		return FindVisibleCell(OCCUPANCY, ORIGIN.row, ORIGIN.column - 1, -1, true);
	}

	// 下隣は、結合の下端の次の行へ入る
	if (direction === 'down') {
		return FindVerticalAdjacentCell(OCCUPANCY, ORIGIN, position.column, 1);
	}

	return FindVerticalAdjacentCell(OCCUPANCY, ORIGIN, position.column, -1);
}

/**
 * 結合／解除の対象矩形を決める。複数セル選択を優先し、1セルなら結合全体へ広げる
 * @param data - 表
 * @param selected - ドラッグ選択
 * @param clicked - クリック位置
 * @returns 結合／解除の対象矩形を決める。複数セル選択を優先し、1セルなら結合全体へ広げる。無ければ null
 */
export function ResolveTableMergeRect(data: TableData, selected: TableSelectionRect | null, clicked: TableCellPosition | null): TableSelectionRect | null {
	// 複数セルのドラッグ選択は、そのまま結合の対象にする
	if (selected && IsMultiCellTableSelectionRect(selected)) {
		return selected;
	}

	// クリック位置。無ければ 1 セル選択の左上。どちらも無ければ null
	const POSITION =
		clicked ??
		(selected
			? {
				// 選択の上端
				row: selected.startRow,
				// 選択の左端
				column: selected.startColumn
			}
			: null);
	// 位置が決まらないときは対象矩形を作らない
	if (!POSITION) {
		return null;
	}

	// 結合の占有。1 セルが結合全体ならそこへ広げる
	const OCCUPANCY = BuildTableOccupancy(data);
	// 位置の起点
	const ORIGIN    = GetTableCellOrigin(OCCUPANCY, POSITION);
	// 起点の占有。範囲外なら undefined
	const CELL      = OCCUPANCY.cells[ORIGIN.row]?.[ORIGIN.column];
	// 列か行が 2 以上の結合は、その全体を対象にする。どちらも 1 なら 1 セル
	if (CELL && (CELL.colspan > 1 || CELL.rowspan > 1)) {
		// 結合全体の矩形
		return {
			// 起点の行
			startRow: ORIGIN.row,
			// 起点の列
			startColumn: ORIGIN.column,
			// 結合の最終行
			endRow: ORIGIN.row + CELL.rowspan - 1,
			// 結合の最終列
			endColumn: ORIGIN.column + CELL.colspan - 1
		};
	}

	return NormalizeTableSelectionRect(ORIGIN, ORIGIN);
}

/**
 * 表示上の位置から、文書上のセルソースを返す
 * @param data - セルソースを持つ表
 * @param position - 見出し行を 0 とした位置
 * @returns その位置のソース。範囲外なら null
 */
function GetCellSource(data: TableData, position: TableCellPosition): { from: number; to: number; text: string } | null {
	// 見出し行は headerSources から取る
	if (position.row === 0) {
		return data.headerSources[position.column] ?? null;
	}

	return data.rowSources[position.row - 1]?.[position.column] ?? null;
}

/**
 * 選択矩形を、表の端の内側へ収める
 * @param rect - 収める前の矩形
 * @param occupancy - 行数と列数の上限に使う占有
 * @returns 端に収めた矩形
 */
function ClampSelectionRect(rect: TableSelectionRect, occupancy: TableOccupancy): TableSelectionRect {
	// 収められる最終行。行が 0 でも 0
	const LAST_ROW    = Math.max(0, occupancy.rowCount - 1);
	// 収められる最終列。列が 0 でも 0
	const LAST_COLUMN = Math.max(0, occupancy.columnCount - 1);
	// 各端を 0 から最終番号へ収めた矩形
	return {
		// 上端。0 未満や表の外は端へ戻す
		startRow: Math.min(Math.max(0, rect.startRow), LAST_ROW),
		// 左端。0 未満や表の外は端へ戻す
		startColumn: Math.min(Math.max(0, rect.startColumn), LAST_COLUMN),
		// 下端。0 未満や表の外は端へ戻す
		endRow: Math.min(Math.max(0, rect.endRow), LAST_ROW),
		// 右端。0 未満や表の外は端へ戻す
		endColumn: Math.min(Math.max(0, rect.endColumn), LAST_COLUMN)
	};
}

/**
 * 文書変更を、後ろの位置から適用できる順に並べる
 * 前の置換で後ろの位置がずれないようにする
 * @param changes - 並べ替える変更。配列自体は変えない
 * @returns from の降順
 */
function SortChangesDescending(changes: TableDocumentChange[]): TableDocumentChange[] {
	return [...changes].sort((left, right) => right.from - left.from || right.to - left.to);
}

/**
 * 縦方向は覆われているマスの原点へ入る。同じ結合の中は飛ばす
 * @param occupancy - 占有
 * @param origin - 現在の原点
 * @param preferredColumn - 着地したい列
 * @param step - 進み
 * @returns 縦方向は覆われているマスの原点へ入る。同じ結合の中は飛ばす。無ければ null
 */
function FindVerticalAdjacentCell(occupancy: TableOccupancy, origin: TableCellPosition, preferredColumn: number, step: 1 | -1): TableCellPosition | null {
	// いまの起点の占有。範囲外なら undefined
	const ORIGIN_CELL = occupancy.cells[origin.row]?.[origin.column];
	// 着地したい列。表の端へ収める
	const COLUMN      = Math.min(Math.max(0, preferredColumn), Math.max(0, occupancy.columnCount - 1));
	// 探索を始める行。下は結合の下端の次、上は起点の直前
	let row           = step === 1 ? origin.row + (ORIGIN_CELL?.rowspan ?? 1) : origin.row - 1;
	while (row >= 0 && row < occupancy.rowCount) {
		// 着地列の占有。行が短ければ undefined
		const CELL = occupancy.cells[row]?.[COLUMN];
		// マスがあるときだけ、その起点が別セルかを見る
		if (CELL) {
			// 覆いの起点。同じ結合の中なら現在位置と一致する
			const LANDED = {
				// 起点の行
				row: CELL.originRow,
				// 起点の列
				column: CELL.originColumn
			};
			// いまのセルと違う起点だけ隣として返す。どちらか一方が違えば返す
			if (LANDED.row !== origin.row || LANDED.column !== origin.column) {
				return LANDED;
			}
		}

		row += step;
	}

	return null;
}

/**
 * 覆われていない隣のセルを、指定方向へ探す
 * @param occupancy - 覆いを判定する占有グリッド
 * @param row - 探索を始める行。見出しを 0 とする
 * @param column - 探索を始める列
 * @param step - 行方向の進み。正は下、負は上
 * @param wrapRow - 行端で隣の行へ折り返すなら true
 * @returns 見えるセル。見つからなければ null
 */
function FindVisibleCell(occupancy: TableOccupancy, row: number, column: number, step: 1 | -1, wrapRow: boolean): TableCellPosition | null {
	// 探索中の行。端で折り返すときは増減する
	let nextRow    = row;
	// 探索中の列。端で折り返すときは反対側へ移る
	let nextColumn = column;
	while (nextRow >= 0 && nextRow < occupancy.rowCount) {
		// 行端で折り返す探索だけ、列のはみ出しを隣の行へ送る
		if (wrapRow) {
			// 右端を超えた列は次の行の先頭へ移す
			if (nextColumn >= occupancy.columnCount) {
				nextRow   += 1;
				nextColumn = 0;
				continue;
			}

			// 左端より前の列は前の行の末尾へ移す
			if (nextColumn < 0) {
				nextRow   -= 1;
				nextColumn = occupancy.columnCount - 1;
				continue;
			}
			// 行端で折り返さない探索では、表の外へ出たら隣は無い
		} else if (nextColumn < 0 || nextColumn >= occupancy.columnCount) {
			return null;
		}

		// このマスの占有。範囲外は undefined
		const CELL = occupancy.cells[nextRow]?.[nextColumn];
		// 覆われていないマスだけ見える隣として返す。どちらか一方が欠けても次へ進む
		if (CELL && !CELL.covered) {
			// 見えるセルの位置
			return {
				// 探索中の行
				row: nextRow,
				// 探索中の列
				column: nextColumn
			};
		}

		// 行端で折り返す探索は列を、そうでなければ行を進める
		if (wrapRow) {
			nextColumn += step;
		} else {
			nextRow += step;
		}
	}

	return null;
}

/**
 * 表示用ノードの末尾から、属性として付いた文字列を除く
 * @param nodes - セルの表示ノード
 * @param suffix - 除く末尾文字列。空ならノードをそのまま返す
 * @returns 末尾を除いたノード。元の配列は変えない
 */
function TrimNodesSuffix(nodes: TableCellNode[], suffix: string): TableCellNode[] {
	// ノードが無い、または除く文字が無いときはそのまま返す。どちらか一方でも元の配列
	if (nodes.length === 0 || suffix.length === 0) {
		return nodes;
	}

	// 元の配列を変えないための複製
	const CLONED = nodes.map((node) => CloneTableCellNode(node));
	// まだ除き切れていない末尾
	let remain   = suffix;
	for (let index = CLONED.length - 1; index >= 0 && remain.length > 0; index -= 1) {
		// 末尾から見るノード
		const NODE = CLONED[index]!;
		// テキストノードだけ、末尾の文字を直接削る
		if (NODE.kind === 'text') {
			// このノードが残りの末尾を全部持っているとき、その分だけ削って終える
			if (NODE.text.endsWith(remain)) {
				NODE.text = NODE.text.slice(0, -remain.length);
				remain    = '';
				break;
			}

			// 残りの末尾がこのノード全体のとき、ノードを空にして残りを短くする
			if (remain.endsWith(NODE.text)) {
				remain    = remain.slice(0, -NODE.text.length);
				NODE.text = '';
				continue;
			}

			break;
		}

		// 子を持つノードは、子の末尾から同じ残りを削る
		if (NodeHasChildren(NODE) && NODE.children.length > 0) {
			NODE.children   = TrimNodesSuffix(NODE.children, remain);
			// 削ったあとのプレーンテキスト。残りと突き合わせる
			const FLATTENED = FlattenNodeText(NODE);
			// 子を削った結果が残りの末尾と一致したら、このノードで除き終わる
			if (FLATTENED.endsWith(remain)) {
				remain = '';
				// 残りがこのノードの文字で終わるなら、その分だけ残りを減らす
			} else if (remain.endsWith(FLATTENED)) {
				remain = remain.slice(0, -FLATTENED.length);
			} else {
				break;
			}
		}
	}

	return CLONED.filter((node) => node.kind !== 'text' || node.text.length > 0);
}

/**
 * @param node - ノード
 * @returns 子を持つ表セルノードなら true
 */
function NodeHasChildren(node: TableCellNode): node is TableCellNode & { children: TableCellNode[] } {
	return node.kind !== 'text' && node.kind !== 'br' && node.kind !== 'image';
}

/**
 * 表セルの表示ノードを、子も含めて複製する
 * @param node - 複製するノード。元は変えない
 * @returns 新しいノード。葉はそのまま写す
 */
function CloneTableCellNode(node: TableCellNode): TableCellNode {
	// 葉ノードは子が無いので、プロパティだけ写す
	if (node.kind === 'text' || node.kind === 'br' || node.kind === 'image') {
		return { ...node };
	}

	// HTML は属性と子を別オブジェクトへ写す
	if (node.kind === 'html') {
		return {
			...node,
			attributes: { ...node.attributes },
			children: node.children.map((child) => CloneTableCellNode(child))
		};
	}

	// リンクは子だけ別配列へ写す
	if (node.kind === 'link') {
		return { ...node, children: node.children.map((child) => CloneTableCellNode(child)) };
	}

	return { ...node, children: node.children.map((child) => CloneTableCellNode(child)) };
}

/**
 * 表示ノードを、子の文字も含めたプレーンテキストにする
 * 改行は改行文字、画像は空にする
 * @param node - 平坦化するノード
 * @returns 連結した文字
 */
function FlattenNodeText(node: TableCellNode): string {
	// テキストはそのまま文字にする
	if (node.kind === 'text') {
		return node.text;
	}

	// 改行と画像は文字を持たない
	if (node.kind === 'br' || node.kind === 'image') {
		return '';
	}

	return node.children.map((child) => FlattenNodeText(child)).join('');
}
