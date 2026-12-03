/**
 * ドラッグで決めた表セル画像の幅を、プロセス内の Map に覚えておく
 * ノートへの保存はせず、呼び出し側が remember / recall / forget で読み書きする
 * @file
 */
/**
 * 幅を覚える表セルの位置
 * 行と列は 0 始まりの整数。パスが取れないときの予備キーにも使う
 */
export type CellImagePosition = {
	/** 表内の行番号。0 始まりの整数 */
	row: number;
	/** 表内の列番号。0 始まりの整数 */
	column: number;
};

/**
 * 正規化した画像パスから幅（px）への対応
 * 実行中だけ保持し、パスが空の画像は入れない
 */
const WIDTHS_BY_PATH = new Map<string, number>();

/**
 * セル位置とパスから幅（px）への対応
 * パス単独で引けないときの予備。キーは `行:列` と `行:列:パス` の両方を入れる
 */
const WIDTHS_BY_CELL = new Map<string, number>();

/**
 * パスを、記憶キーとして比較できる形へ揃える
 * 前後の空白を除き、区切りをバックスラッシュに統一して小文字化する
 * @param path - 画像パス。空や空白だけならキーは空文字
 * @returns 比較用のパス。空文字は記憶キーに使わない
 */
function NormalizePath(path: string): string {
	return path.trim().replaceAll('/', '\\').toLowerCase();
}

/**
 * セル位置の記憶キーを返す
 * パスを付けると `行:列:パス`、省略すると `行:列:` になる
 * @param cell - 表セルの行と列。整数であることは呼び出し側が確認する
 * @param path - 画像パス。省略時はセル位置だけのキー
 * @returns widthsByCell のキー
 */
function CellKey(cell: CellImagePosition, path: string = ''): string {
	return `${cell.row}:${cell.column}:${NormalizePath(path)}`;
}

/**
 * ドラッグで決めたセル画像幅を覚える
 * 24px 未満は 24 に切り上げ、小数は四捨五入する。パスが空でも、セルが整数ならセルキーへ入れる
 * @param path - 画像パス。空や空白だけならパスキーは作らない
 * @param width - 幅（px）。24 未満は 24 として覚える
 * @param cell - 表セル位置。行と列が整数のときだけセルキーを更新する
 */
export function RememberCellImageWidth(path: string, width: number, cell?: CellImagePosition): void {
	// 覚える幅（px）。24 未満は 24 に切り上げ、小数は四捨五入
	const ROUNDED = Math.max(24, Math.round(width));
	// 比較用のパス。空白だけなら空文字で、パスキーは作らない
	const KEY     = NormalizePath(path);
	// パスが空でなければパスから幅を引けるようにする。空ならセルキーだけが候補
	if (KEY) {
		WIDTHS_BY_PATH.set(KEY, ROUNDED);
	}

	// セルがあり、行と列が両方整数のときだけセルキーを更新する。どれか一つが欠けてもパスキー以外は変えない
	if (cell && Number.isInteger(cell.row) && Number.isInteger(cell.column)) {
		WIDTHS_BY_CELL.set(CellKey(cell, path), ROUNDED);
		WIDTHS_BY_CELL.set(CellKey(cell), ROUNDED);
	}
}

/**
 * 覚えたセル画像幅を返す
 * パスの記憶を優先し、無ければ同じセルのパス付きキー、それも無ければセルだけのキーを見る
 * @param path - 画像パス。正規化してから引く
 * @param cell - 表セル位置。パスで見つからないときの予備
 * @returns 幅（px）。覚えていない、またはセルが整数でないときは undefined
 */
export function RecallCellImageWidth(path: string, cell?: CellImagePosition): number | undefined {
	// パスで覚えた幅（px）。覚えていなければ undefined。0 は入らない
	const FROM_PATH = WIDTHS_BY_PATH.get(NormalizePath(path));
	// パスの記憶があるときはセルを見ない
	if (FROM_PATH) {
		return FROM_PATH;
	}

	// セルが無い、または行か列が整数でないときはパス以外を見ない。どれか一つでも欠ければ undefined
	if (!cell || !Number.isInteger(cell.row) || !Number.isInteger(cell.column)) {
		return undefined;
	}

	return WIDTHS_BY_CELL.get(CellKey(cell, path)) ?? WIDTHS_BY_CELL.get(CellKey(cell));
}

/**
 * 覚えたセル画像幅を消す
 * パスがあれば、そのパスで終わるセルキーもまとめて削除する
 * @param path - 画像パス。空でもセル指定があればセルキーは消す
 * @param cell - 表セル位置。整数のとき、パス付きとセルだけのキーを消す
 */
export function ForgetCellImageWidth(path: string, cell?: CellImagePosition): void {
	// 消すパスの比較形。空ならパスキーは消さない
	const KEY = NormalizePath(path);
	// パスがあるとき、そのパスの記憶と、キー末尾がそのパスのセル記憶を消す
	if (KEY) {
		WIDTHS_BY_PATH.delete(KEY);
		for (const STORED of [...WIDTHS_BY_CELL.keys()]) {
			// セルキーの末尾がそのパスなら、行と列が違っても同じ画像の記憶を消す
			if (STORED.endsWith(`:${KEY}`)) {
				WIDTHS_BY_CELL.delete(STORED);
			}
		}
	}

	// セル位置が整数のとき、パス付きとセルだけのキーを消す。どれか一つが欠けてもセル位置の削除はしない
	if (cell && Number.isInteger(cell.row) && Number.isInteger(cell.column)) {
		WIDTHS_BY_CELL.delete(CellKey(cell, path));
		WIDTHS_BY_CELL.delete(CellKey(cell));
	}
}

/**
 * 試験用に、覚えたセル画像幅をすべて消す
 * 本番の画面遷移からは呼ばず、テストの前後で Map を空にする
 */
export function ClearCellImageWidths(): void {
	WIDTHS_BY_PATH.clear();
	WIDTHS_BY_CELL.clear();
}
